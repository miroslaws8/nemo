import fs from "node:fs";
import path from "node:path";
import { testsDirectory } from "../../../engine/paths";
import type { ISkillChannel } from "../../../engine/types";
import { HttpError } from "../http-error";
import { REGISTRY_SYNC_MS } from "../settings";
import { SkillBucket } from "../skills/skill-registry";
import { changedSince, promotion, versionOn } from "../skills/skill-stores";
import { BucketMirror } from "../stores/bucket-mirror";
import { TEST_FILES } from "../stores/files";
import { hashOf, isInGit, readText, writeWhole } from "../stores/meta";
import { VersionedFolder } from "../stores/versioned-folder";
import type {
  IResolvedStoredTest,
  ISkillRegistrySettings,
  IStoredEntry,
  ITestStore,
} from "../types";

// Tests written in the console (docs/guide.md → Test store), kept outside git: a test's id is its
// path under tests/ ("demo/pricing.test.yaml"). On a developer's machine the store is the working
// tree's tests/ itself (every file there, no versions); a server console keeps its own versioned
// store on the data volume; given QA_CONSOLE_TESTS_STORE=s3, every console shares one in the
// skill store's bucket, under tests/. A stored test has versions; an environment runs the newest
// or the one promoted to prod (its test_channel).

/** A test's path under tests/: lowercase folders and a <name>.test.yaml, nothing that climbs out. */
export const STORED_TEST_PATH =
  /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*\.test\.yaml$/;

export function checkStoredPath(testPath: string): string {
  if (!STORED_TEST_PATH.test(testPath)) {
    throw new HttpError(
      400,
      `${testPath} is not a test path: lowercase folders under tests/ and a name ending .test.yaml, e.g. demo/pricing.test.yaml`
    );
  }
  return testPath;
}

function resolvedFrom(
  entries: IStoredEntry[],
  channel: ISkillChannel,
  yamlOf: (testPath: string, version: number) => string | null
): IResolvedStoredTest[] {
  return entries.flatMap((entry) => {
    const version = versionOn(channel, entry);
    const yaml = version === null ? null : yamlOf(entry.name, version);
    return version === null || yaml === null
      ? []
      : [{ path: entry.name, version, yaml }];
  });
}

/** A server console's own store on the data volume. */
export class ConsoleTests implements ITestStore {
  readonly kind = "console";
  readonly readOnly = null;
  readonly wins = true;
  private readonly folder: VersionedFolder;

  constructor(root: string) {
    this.folder = new VersionedFolder(root, TEST_FILES);
  }

  list(): IStoredEntry[] {
    return this.folder.names().flatMap((name) => {
      const entry = this.folder.entry(name);
      return entry === null ? [] : [entry];
    });
  }

  current(testPath: string): IStoredEntry | null {
    return this.folder.entry(checkStoredPath(testPath));
  }

  yamlOf(testPath: string, version: number): string | null {
    return this.folder.yamlOf(checkStoredPath(testPath), version);
  }

  async add(testPath: string, yaml: string, by: string | null): Promise<void> {
    if (this.folder.has(checkStoredPath(testPath))) {
      throw new HttpError(
        409,
        `${testPath} is in the test store already: open it to change it`
      );
    }
    await this.folder.writeVersion(testPath, [], null, yaml, by);
  }

  async replace(
    testPath: string,
    yaml: string,
    basedOn: string,
    by: string | null
  ): Promise<void> {
    const now = this.existing(testPath);
    if (now.hash !== basedOn) {
      throw changedSince(testPath);
    }
    await this.folder.writeVersion(testPath, now.versions, now.prod, yaml, by);
  }

  async promote(
    testPath: string,
    version: number,
    by: string | null
  ): Promise<void> {
    const now = this.existing(testPath);
    await this.folder.writeMeta(
      testPath,
      now.versions,
      promotion(now, version, by)
    );
  }

  removable(testPath: string): boolean {
    return this.current(testPath) !== null;
  }

  async remove(testPath: string): Promise<void> {
    this.existing(testPath);
    await this.folder.remove(testPath);
  }

  resolve(channel: ISkillChannel): IResolvedStoredTest[] {
    return resolvedFrom(this.list(), channel, (testPath, version) =>
      this.folder.yamlOf(testPath, version)
    );
  }

  private existing(testPath: string): IStoredEntry {
    const now = this.current(testPath);
    if (now === null) {
      throw new HttpError(404, `${testPath} is not in the test store`);
    }
    return now;
  }
}

/** The bucket every console shares (QA_CONSOLE_TESTS_STORE=s3), read from its mirror. */
export class RegistryTests implements ITestStore {
  readonly kind = "registry";
  readonly wins = true;
  private readonly store: BucketMirror;

  constructor(
    settings: ISkillRegistrySettings,
    dataDir: string,
    // Why this console only reads the bucket; null: it writes too.
    readonly readOnly: string | null
  ) {
    this.store = new BucketMirror(
      new SkillBucket(settings),
      `${settings.prefix}${TEST_FILES.registryFolder}`,
      path.join(dataDir, TEST_FILES.mirrorDir),
      TEST_FILES
    );
    this.store.keepSynced(REGISTRY_SYNC_MS, "Test store");
  }

  list(): IStoredEntry[] {
    return this.store.local.names().flatMap((name) => {
      const entry = this.store.local.entry(name);
      return entry === null ? [] : [entry];
    });
  }

  current(testPath: string): IStoredEntry | null {
    return this.store.local.entry(checkStoredPath(testPath));
  }

  yamlOf(testPath: string, version: number): string | null {
    return this.store.local.yamlOf(checkStoredPath(testPath), version);
  }

  async add(testPath: string, yaml: string, by: string | null): Promise<void> {
    this.requireWritable();
    await this.store.sync();
    if (this.current(testPath) !== null) {
      throw new HttpError(
        409,
        `${testPath} is in the test store already: open it to change it`
      );
    }
    await this.store.publish(testPath, [], null, yaml, by);
  }

  async replace(
    testPath: string,
    yaml: string,
    basedOn: string,
    by: string | null
  ): Promise<void> {
    this.requireWritable();
    await this.store.sync();
    const now = this.existing(testPath);
    if (now.hash !== basedOn) {
      throw changedSince(testPath);
    }
    await this.store.publish(testPath, now.versions, now.prod, yaml, by);
  }

  async promote(
    testPath: string,
    version: number,
    by: string | null
  ): Promise<void> {
    this.requireWritable();
    await this.store.sync();
    const now = this.existing(testPath);
    await this.store.writeMeta(
      testPath,
      now.versions,
      promotion(now, version, by)
    );
  }

  removable(testPath: string): boolean {
    return this.readOnly === null && this.current(testPath) !== null;
  }

  async remove(testPath: string): Promise<void> {
    this.requireWritable();
    await this.store.sync();
    this.existing(testPath);
    await this.store.removeAll(testPath);
  }

  resolve(channel: ISkillChannel): IResolvedStoredTest[] {
    return resolvedFrom(this.list(), channel, (testPath, version) =>
      this.store.local.yamlOf(testPath, version)
    );
  }

  private existing(testPath: string): IStoredEntry {
    const now = this.current(testPath);
    if (now === null) {
      throw new HttpError(404, `${testPath} is not in the test store`);
    }
    return now;
  }

  private requireWritable(): void {
    if (this.readOnly !== null) {
      throw new HttpError(403, this.readOnly);
    }
  }
}

/** A developer's machine: the working tree's tests/ itself; a run has these files already. */
export class WorkingTreeTests implements ITestStore {
  readonly kind = "working-tree";
  readonly readOnly = null;
  readonly wins = false;

  constructor(private readonly root: string = testsDirectory()) {}

  list(): IStoredEntry[] {
    if (!fs.existsSync(this.root)) {
      return [];
    }
    return fs
      .readdirSync(this.root, { recursive: true, encoding: "utf8" })
      .map((entry) => entry.split(path.sep).join("/"))
      .filter((entry) => STORED_TEST_PATH.test(entry))
      .sort()
      .flatMap((entry) => {
        const current = this.current(entry);
        return current === null ? [] : [current];
      });
  }

  current(testPath: string): IStoredEntry | null {
    const yaml = readText(this.fileOf(testPath));
    return yaml === null
      ? null
      : {
          name: testPath,
          yaml,
          hash: hashOf(yaml),
          version: null,
          versions: [],
          prod: null,
        };
  }

  yamlOf(testPath: string): string | null {
    return readText(this.fileOf(testPath));
  }

  async add(testPath: string, yaml: string): Promise<void> {
    const file = this.fileOf(testPath);
    if (fs.existsSync(file)) {
      throw new HttpError(409, `tests/${testPath} exists already`);
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeWhole(file, TEST_FILES.asStored(yaml), 0o644);
  }

  async replace(
    testPath: string,
    yaml: string,
    basedOn: string
  ): Promise<void> {
    const now = this.current(testPath);
    if (now === null) {
      throw new HttpError(404, `tests/${testPath} is not there`);
    }
    if (now.hash !== basedOn) {
      throw changedSince(testPath);
    }
    writeWhole(this.fileOf(testPath), TEST_FILES.asStored(yaml), 0o644);
  }

  async promote(): Promise<void> {
    throw new HttpError(
      409,
      "A test in the working tree has no versions to promote: commit it, and prod runs it from main"
    );
  }

  removable(testPath: string): boolean {
    return this.current(testPath) !== null && !isInGit(this.fileOf(testPath));
  }

  async remove(testPath: string): Promise<void> {
    if (!this.removable(testPath)) {
      throw new HttpError(
        409,
        `tests/${testPath} is kept by git: delete it in a commit`
      );
    }
    fs.rmSync(this.fileOf(testPath));
  }

  resolve(): IResolvedStoredTest[] {
    return [];
  }

  private fileOf(testPath: string): string {
    return path.join(this.root, checkStoredPath(testPath));
  }
}
