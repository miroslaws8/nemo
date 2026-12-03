import fs from "node:fs";
import path from "node:path";
import type { ISkillPromotion, ISkillVersion } from "../../shared/types";
import { hashOf, metaText, readText, writeWhole } from "./meta";
import type { IBucket, IStoreFiles } from "../types";
import { VersionedFolder } from "./versioned-folder";

// A store kept in a bucket every console shares (skills, tests), mirrored on the data volume and
// read from there: the same <name>/meta.json and v<n>/<file> as a VersionedFolder, under the
// store's folder in the bucket. A new version puts its file first (refused, 409, when another
// console wrote that version first) and then the meta.json naming it, so a reader never meets a
// meta.json whose version is not there yet. Sync brings down what changed (the versions' files
// before the meta.json naming them) and drops what went.

const META = "meta.json";

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** What the mirror takes from the bucket: each name's meta.json and its versions' files. */
function mirroredPattern(files: IStoreFiles): RegExp {
  const segment = "[a-z0-9][a-z0-9_.-]*";
  const name = files.nested ? `${segment}(?:/${segment})*` : segment;
  return new RegExp(
    `^${name}/(?:${META.replace(".", "\\.")}|v[1-9][0-9]*/${escapeRegExp(
      files.fileName
    )})$`
  );
}

export class BucketMirror {
  /** The mirror on the data volume: what the store reads from. */
  readonly local: VersionedFolder;
  private readonly mirrored: RegExp;
  // The ETag of each object the mirror holds, by its path under the folder.
  private readonly indexFile: string;
  private syncing: Promise<void> | null = null;

  constructor(
    private readonly bucket: IBucket,
    // The store's folder in the bucket, the settings' prefix included ("team/tests/").
    private readonly folder: string,
    private readonly mirrorRoot: string,
    private readonly files: IStoreFiles
  ) {
    this.local = new VersionedFolder(mirrorRoot, files);
    this.mirrored = mirroredPattern(files);
    this.indexFile = `${mirrorRoot}.etags.json`;
  }

  /** The mirror made the bucket's (one sync at a time; a caller during one waits for it). */
  sync(): Promise<void> {
    this.syncing ??= this.pull().finally(() => {
      this.syncing = null;
    });
    return this.syncing;
  }

  /** Syncs now and every `everyMs`, logging a bucket that does not answer as `label`. */
  keepSynced(everyMs: number, label: string): void {
    const quietly = async (): Promise<void> => {
      try {
        await this.sync();
      } catch (error) {
        console.error(
          `${label}: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    };
    void quietly();
    setInterval(() => void quietly(), everyMs).unref();
  }

  /** A new version after `earlier`: its file (only if new), then meta.json, then the mirror. */
  async publish(
    name: string,
    earlier: ISkillVersion[],
    prod: ISkillPromotion | null,
    yaml: string,
    by: string | null
  ): Promise<void> {
    const stored = this.files.asStored(yaml);
    const version = (earlier.at(-1)?.version ?? 0) + 1;
    await this.bucket.write(
      `${this.folder}${name}/v${version}/${this.files.fileName}`,
      stored,
      true
    );
    await this.writeMeta(
      name,
      [
        ...earlier,
        { version, by, at: new Date().toISOString(), hash: hashOf(stored) },
      ],
      prod
    );
  }

  // Only over the meta.json this console last saw (its ETag): a change another console made in
  // between is refused (409), never lost.
  async writeMeta(
    name: string,
    versions: ISkillVersion[],
    prod: ISkillPromotion | null
  ): Promise<void> {
    const seen = this.readIndex()[`${name}/${META}`];
    await this.bucket.write(
      `${this.folder}${name}/${META}`,
      metaText(versions, prod),
      seen === undefined,
      seen
    );
    await this.sync();
  }

  // meta.json first (the name is gone for every console at once), then its versions' files.
  async removeAll(name: string): Promise<void> {
    const objects = (await this.bucket.list(`${this.folder}${name}/`)).sort(
      (first, second) =>
        Number(second.key.endsWith(META)) - Number(first.key.endsWith(META))
    );
    for (const object of objects) {
      await this.bucket.remove(object.key);
    }
    await this.sync();
  }

  private async pull(): Promise<void> {
    const objects = (await this.bucket.list(this.folder))
      .map((object) => ({
        ...object,
        relative: object.key.slice(this.folder.length),
      }))
      .filter((object) => this.mirrored.test(object.relative))
      .sort(
        (first, second) =>
          Number(first.relative.endsWith(META)) -
          Number(second.relative.endsWith(META))
      );
    const known = this.readIndex();
    const next: Record<string, string> = {};
    for (const object of objects) {
      const file = path.join(this.mirrorRoot, object.relative);
      if (known[object.relative] !== object.etag || !fs.existsSync(file)) {
        const text = await this.bucket.read(object.key);
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        writeWhole(file, text, 0o600);
      }
      next[object.relative] = object.etag;
    }
    for (const relative of Object.keys(known)) {
      if (!(relative in next) && this.mirrored.test(relative)) {
        fs.rmSync(path.join(this.mirrorRoot, relative), { force: true });
      }
    }
    writeWhole(this.indexFile, `${JSON.stringify(next)}\n`, 0o600);
  }

  private readIndex(): Record<string, string> {
    try {
      const parsed: unknown = JSON.parse(readText(this.indexFile) ?? "{}");
      return typeof parsed === "object" && parsed !== null
        ? Object.fromEntries(
            Object.entries(parsed).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string"
            )
          )
        : {};
    } catch {
      return {};
    }
  }
}
