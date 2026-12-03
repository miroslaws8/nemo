import fs from "node:fs";
import path from "node:path";
import type { ISkillPromotion, ISkillVersion } from "../../shared/types";
import { HttpError } from "../http-error";
import { hashOf, metaSchema, metaText, readText, writeWhole } from "./meta";
import type { IStoredEntry, IStoreFiles } from "../types";

// A store's names on disk (a server console's own store, or a bucket's mirror): <root>/<name>/
// meta.json naming the versions and the one promoted to prod, and v<n>/<file> for each version,
// never changed once written. A version's file is written before the meta.json naming it, so a
// crash in between leaves the previous version current.

const META = "meta.json";

export class VersionedFolder {
  constructor(
    private readonly root: string,
    private readonly files: IStoreFiles
  ) {
    fs.mkdirSync(this.root, { recursive: true, mode: 0o700 });
    fs.chmodSync(this.root, 0o700);
  }

  /** Every name with a meta.json, sorted: nested ones too when the store allows them. */
  names(): string[] {
    const names = this.files.nested
      ? fs
          .readdirSync(this.root, { recursive: true, encoding: "utf8" })
          .filter((entry) => path.basename(entry) === META)
          .map((entry) => path.dirname(entry).split(path.sep).join("/"))
      : fs
          .readdirSync(this.root)
          .filter((name) => fs.existsSync(path.join(this.root, name, META)));
    return names.filter((name) => name !== ".").sort();
  }

  /** Whether the name has a folder here, a version or not. */
  has(name: string): boolean {
    return fs.existsSync(this.folderOf(name));
  }

  entry(name: string): IStoredEntry | null {
    const meta = this.metaOf(name);
    const latest = meta?.versions.at(-1);
    if (meta === null || latest === undefined) {
      return null;
    }
    const yaml = this.yamlOf(name, latest.version);
    return yaml === null
      ? null
      : {
          name,
          yaml,
          hash: latest.hash,
          version: latest.version,
          versions: meta.versions,
          prod: meta.prod,
        };
  }

  yamlOf(name: string, version: number): string | null {
    return readText(
      path.join(this.folderOf(name), `v${version}`, this.files.fileName)
    );
  }

  /** A new version after `earlier`: its file, then meta.json naming it; its number. */
  async writeVersion(
    name: string,
    earlier: ISkillVersion[],
    prod: ISkillPromotion | null,
    yaml: string,
    by: string | null
  ): Promise<number> {
    const stored = this.files.asStored(yaml);
    const version = (earlier.at(-1)?.version ?? 0) + 1;
    const folder = path.join(this.folderOf(name), `v${version}`);
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeWhole(path.join(folder, this.files.fileName), stored, 0o600);
    await this.writeMeta(
      name,
      [
        ...earlier,
        { version, by, at: new Date().toISOString(), hash: hashOf(stored) },
      ],
      prod
    );
    return version;
  }

  async writeMeta(
    name: string,
    versions: ISkillVersion[],
    prod: ISkillPromotion | null
  ): Promise<void> {
    writeWhole(
      path.join(this.folderOf(name), META),
      metaText(versions, prod),
      0o600
    );
  }

  async remove(name: string): Promise<void> {
    fs.rmSync(this.folderOf(name), { recursive: true, force: true });
  }

  private folderOf(name: string): string {
    const root = path.resolve(this.root);
    const folder = path.resolve(root, name);
    if (!folder.startsWith(`${root}${path.sep}`)) {
      throw new HttpError(400, `${name} is not a name of this store`);
    }
    return folder;
  }

  private metaOf(name: string): {
    versions: ISkillVersion[];
    prod: ISkillPromotion | null;
  } | null {
    const text = readText(path.join(this.folderOf(name), META));
    if (text === null) {
      return null;
    }
    try {
      const parsed = metaSchema.safeParse(JSON.parse(text));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }
}
