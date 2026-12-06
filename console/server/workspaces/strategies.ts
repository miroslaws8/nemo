import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { buildEnvironment } from "../../../engine/environment";
import {
  nemoRootOf,
  playwrightArgsOf,
  playwrightCliOf,
  protocolFileOf,
} from "../../../engine/installs";
import {
  CONFIG_FILES,
  PACKAGE_ROOT,
  packagePath,
  projectPath,
  projectRoot,
} from "../../../engine/paths";
import { resolveRun } from "../../../engine/run-selection";
import type {
  IBranch,
  ICatalogTest,
  IRunRecord,
  IRunSource,
} from "../../shared/types";
import { listTests } from "../catalog";
import { HttpError } from "../http-error";
import type {
  ICommandLine,
  IConsoleMode,
  IConsoleSettings,
  IEngineFeature,
  IEngineProtocol,
  IGitSettings,
  IPreparedRun,
  IResolvedStoredTest,
  IRunners,
  IStoredSkillFile,
  IWorkspace,
} from "../types";
import { BrowserCache, type IBrowsers } from "./browsers";
import { DepsCache, inFolder, lockfileOf } from "./deps-cache";
import { GitRepo } from "./git-repo";
import { placeStoredSkills, storedSkillsHash } from "./stored-skills";
import { placeStoredTests, storedListHash } from "./stored-tests";
import { runnerEnvironment } from "./runner-env";
import { makeSnapshot, removeSnapshot } from "./snapshots";

// Where a console's tests come from (IWorkspace), by its mode:
//   local  — the working tree the console runs in, as it is now;
//   server — a snapshot of the commit each run was started on: its environment's branch (or the
//            one asked for) at that moment, kept by a pin until the run's folder goes. The commit
//            is a project that uses nemo-qa (in QA_CONSOLE_GIT_PATH of the repository): its tests
//            run with the nemo-qa its lockfile installs, never the console's own.

// The working tree lists a profile again after a minute; a commit's listing never changes.
const WORKING_TREE_LISTING_MS = 60_000;
const COMMIT_LISTINGS_KEPT = 50;
// What a run may be handed of the console's own environment where the tests are its own code.
const RUN_VARIABLES = ["E2E_RUN_DIR", "E2E_RUN_ID", "E2E_SKIP_NEEDS"];

const NO_SOURCE: IRunSource = { ref: null, sha: null };

const protocolSchema = z.object({
  version: z.number().int(),
  features: z.array(z.string()).default([]),
});
// Only what the console checks of a branch's nemo.config.yaml; the run validates the rest.
const branchConfigSchema = z.object({
  environments: z.record(z.string(), z.unknown()),
  profiles: z.record(z.string(), z.unknown()),
});

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function badRequest(error: unknown): HttpError {
  return new HttpError(400, messageOf(error));
}

function readJson<TSchema extends z.ZodType>(
  file: string,
  schema: TSchema
): z.infer<TSchema> {
  return schema.parse(JSON.parse(fs.readFileSync(file, "utf8")));
}

// What this console reads: a commit must speak the same protocol (its Playwright may differ:
// browsers.ts installs the Chromium it takes).
const OWN_PROTOCOL = readJson(
  packagePath("engine", "console-protocol.json"),
  protocolSchema
).version;

// What a listing is told of the store: its tests and its skills, placed in `folder` (removed with
// it), so a stored test, or one whose agent step names a store-only skill, lists as a run has it.
function placeForListing(
  folder: string,
  stored: IResolvedStoredTest[],
  skills: IStoredSkillFile[]
): Record<string, string> {
  return {
    ...(stored.length === 0
      ? {}
      : { E2E_STORED_TESTS: placeStoredTests(folder, stored) }),
    ...(skills.length === 0
      ? {}
      : { E2E_STORED_SKILLS: placeStoredSkills(folder, skills) }),
  };
}

/**
 * The nemo-qa installed in `nodeModules` (a commit's packages): the one its protocol is read from
 * and its runs and listings use, never one the commit checked in under its project. A commit whose
 * packages have none is refused, named by `commit`.
 */
export function installedNemo(nodeModules: string, commit: string): string {
  const installed = path.join(nodeModules, "nemo-qa");
  if (!fs.existsSync(path.join(installed, "package.json"))) {
    throw new HttpError(409, `${commit} does not depend on nemo-qa`);
  }
  return fs.realpathSync(installed);
}

/** The protocol of the nemo-qa installed in `nodeModules` (a commit's packages). */
export function protocolOf(
  nodeModules: string,
  commit: string
): IEngineProtocol {
  const file = protocolFileOf(installedNemo(nodeModules, commit));
  try {
    return readJson(file, protocolSchema);
  } catch (error) {
    throw new HttpError(
      409,
      `${commit}: its nemo-qa has no console protocol the console can read (${messageOf(
        error
      )})`
    );
  }
}

// The working tree's project runs with the nemo-qa it installed (else the console's own), as
// `nemo test` runs it: that install's Playwright and engine config, as the console's own user.
function projectNemo(): string {
  return nemoRootOf(projectRoot()) ?? PACKAGE_ROOT;
}

function playwrightOf(nemoRoot: string): (args: string[]) => ICommandLine {
  return (args) => ({
    program: process.execPath,
    args: playwrightArgsOf(nemoRoot, args),
  });
}

// A commit's page on the hosts nemo may live on; null for any other.
const COMMIT_PAGES: {
  pattern: RegExp;
  page: (match: RegExpMatchArray) => string;
}[] = [
  {
    pattern: /bitbucket\.org[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/,
    page: (match) =>
      `https://bitbucket.org/${match[1]}/${match[2]}/commits/{sha}`,
  },
  {
    pattern: /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/,
    page: (match) => `https://github.com/${match[1]}/${match[2]}/commit/{sha}`,
  },
];

// A commit as a refusal names it: its branch and short sha.
function describeCommit(source: IRunSource): string {
  const sha = source.sha?.slice(0, 7) ?? "?";
  return source.ref === null ? sha : `${source.ref} (${sha})`;
}

function commitPageOf(url: string): string | null {
  for (const host of COMMIT_PAGES) {
    const match = url.match(host.pattern);
    if (match !== null) {
      return host.page(match);
    }
  }
  return null;
}

/** The working tree this console runs in (a developer's machine). */
export class WorkingTree implements IWorkspace {
  readonly testsFrom = "working-tree";
  readonly authoring = { available: true, reason: null };

  private readonly listings = new Map<
    string,
    { at: number; tests: ICatalogTest[] }
  >();

  async resolve(
    env: string,
    profile: string | null,
    ref: string | null
  ): Promise<IRunSource> {
    if (ref !== null) {
      throw new HttpError(
        400,
        "this console runs its working tree: a branch takes a server console"
      );
    }
    try {
      if (profile === null) {
        buildEnvironment(env);
      } else {
        resolveRun(env, profile);
      }
    } catch (error) {
      throw badRequest(error);
    }
    return NO_SOURCE;
  }

  async retrySource(): Promise<IRunSource> {
    return NO_SOURCE;
  }

  async catalog(
    env: string,
    profile: string,
    _source: IRunSource,
    refresh: boolean,
    // The working tree's store is tests/ itself ([]); a shared store's (s3) are listed too.
    stored: IResolvedStoredTest[],
    skills: IStoredSkillFile[]
  ): Promise<ICatalogTest[]> {
    const key = `${env}|${profile}|${storedListHash(stored)}|${storedSkillsHash(
      skills
    )}`;
    const kept = this.listings.get(key);
    if (
      !refresh &&
      kept !== undefined &&
      Date.now() - kept.at < WORKING_TREE_LISTING_MS
    ) {
      return kept.tests;
    }
    const listing = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-listing-"));
    try {
      const placed = placeForListing(listing, stored, skills);
      const tests = await listTests({
        cwd: projectRoot(),
        env: {
          ...this.ownEnvironment(),
          E2E_ENV: env,
          E2E_PROFILE: profile,
          ...placed,
        },
        playwright: playwrightOf(projectNemo()),
      });
      this.listings.set(key, { at: Date.now(), tests });
      return tests;
    } finally {
      fs.rmSync(listing, { recursive: true, force: true });
    }
  }

  // The working tree's engine is the console's own: it does all it says.
  async supports(): Promise<boolean> {
    return true;
  }

  async pin(): Promise<void> {
    return;
  }

  async prepare(
    _record: IRunRecord,
    variables: Record<string, string>
  ): Promise<IPreparedRun> {
    const nemoRoot = projectNemo();
    return {
      cwd: projectRoot(),
      env: { ...this.ownEnvironment(), ...variables },
      playwright: playwrightOf(nemoRoot),
      nemoRoot,
    };
  }

  release(): void {
    return;
  }

  async readFile(
    _source: IRunSource | null,
    file: string
  ): Promise<string | null> {
    try {
      return fs.readFileSync(projectPath(file), "utf8");
    } catch {
      return null;
    }
  }

  async listFolder(
    _source: IRunSource | null,
    folder: string
  ): Promise<string[]> {
    try {
      return fs.readdirSync(projectPath(folder));
    } catch {
      return [];
    }
  }

  async branches(): Promise<IBranch[]> {
    return [];
  }

  async forget(): Promise<void> {
    return;
  }

  toolVariables(): Record<string, string> {
    return {};
  }

  tidy(): void {
    return;
  }

  commitUrl(): string | null {
    return null;
  }

  // The tests are this machine's own code: they get the console's environment, less a run's, in
  // the console's project.
  private ownEnvironment(): NodeJS.ProcessEnv {
    const environment: NodeJS.ProcessEnv = {
      ...process.env,
      NEMO_ROOT: projectRoot(),
    };
    for (const key of RUN_VARIABLES) {
      delete environment[key];
    }
    return environment;
  }
}

/** Snapshots of nemo's commits (a server console). */
export class GitSnapshots implements IWorkspace {
  readonly testsFrom = "git";
  // Its runs reach their models through the console (the model proxy), and a draft goes into the
  // console's test store.
  readonly authoring = { available: true, reason: null };

  private readonly repo: GitRepo;
  private readonly deps: DepsCache;
  private readonly browsers: BrowserCache;
  private readonly workDir: string;
  private readonly authDir: string;
  private readonly page: string | null;
  // The project's folder in the repository ("" its root).
  private readonly projectFolder: string;
  // The protocol of each set of packages (one lockfile: one nemo-qa), once read; a refusal is not
  // kept: it names the commit it was asked for.
  private readonly protocols = new Map<string, IEngineProtocol>();
  // sha|env|profile → the listing (or the one going on).
  private readonly listings = new Map<string, Promise<ICatalogTest[]>>();
  // Commits already found fit for an environment and profile.
  private readonly checked = new Set<string>();
  // The package set and the browsers each prepared run uses.
  private readonly runDeps = new Map<string, string>();
  private readonly runBrowsers = new Map<string, IBrowsers>();

  constructor(
    settings: Pick<IConsoleSettings, "dataDir">,
    git: IGitSettings,
    private readonly runners: IRunners
  ) {
    this.repo = new GitRepo(
      path.join(settings.dataDir, "git", "nemo.git"),
      git
    );
    this.deps = new DepsCache(path.join(settings.dataDir, "deps"), {
      pnpmStore: path.join(settings.dataDir, "pnpm-store"),
      npmCache: path.join(settings.dataDir, "npm-cache"),
    });
    this.browsers = new BrowserCache(path.join(settings.dataDir, "browsers"));
    this.workDir = path.join(settings.dataDir, "work");
    this.authDir = path.join(settings.dataDir, "auth");
    this.page = commitPageOf(git.url);
    this.projectFolder = git.projectPath;
  }

  async resolve(
    env: string,
    profile: string | null,
    ref: string | null
  ): Promise<IRunSource> {
    let branch: string;
    try {
      branch = ref ?? buildEnvironment(env).branch;
    } catch (error) {
      throw badRequest(error);
    }
    const sha = await this.repo.branchHead(branch);
    await this.checkCommit(branch, sha, env, profile);
    return { ref: branch, sha };
  }

  async retrySource(parent: IRunRecord): Promise<IRunSource> {
    return parent.sha === null
      ? this.resolve(
          parent.env,
          parent.agent === null ? parent.profile : null,
          null
        )
      : { ref: parent.ref, sha: parent.sha };
  }

  async catalog(
    env: string,
    profile: string,
    source: IRunSource,
    refresh: boolean,
    stored: IResolvedStoredTest[],
    skills: IStoredSkillFile[]
  ): Promise<ICatalogTest[]> {
    const sha = this.shaOf(source);
    const key = `${sha}|${env}|${profile}|${storedListHash(
      stored
    )}|${storedSkillsHash(skills)}`;
    const kept = this.listings.get(key);
    if (kept !== undefined && !refresh) {
      return kept;
    }
    const listing = this.list(sha, env, profile, stored, skills).catch(
      (error: unknown) => {
        this.listings.delete(key);
        throw error;
      }
    );
    this.listings.set(key, listing);
    for (const old of this.listings.keys()) {
      if (this.listings.size <= COMMIT_LISTINGS_KEPT) {
        break;
      }
      this.listings.delete(old);
    }
    return listing;
  }

  async pin(runId: string, source: IRunSource): Promise<void> {
    await this.repo.pin(runId, this.shaOf(source));
  }

  // A commit whose packages do not install (or that has none) says why: that is not an engine
  // without the feature.
  async supports(
    source: IRunSource,
    feature: IEngineFeature
  ): Promise<boolean> {
    const protocol = await this.protocolAt(
      this.shaOf(source),
      describeCommit(source)
    );
    return protocol.features.includes(feature);
  }

  async prepare(
    record: IRunRecord,
    variables: Record<string, string>,
    signal: AbortSignal
  ): Promise<IPreparedRun> {
    const folder = path.join(this.workDir, record.id);
    removeSnapshot(folder);
    const snapshot = await this.snapshot(
      this.shaOf(record),
      folder,
      record.env,
      signal
    );
    this.runDeps.set(record.id, snapshot.depsKey);
    const browsers = await this.browsers.acquire(
      playwrightCliOf(snapshot.nemoRoot),
      signal
    );
    this.runBrowsers.set(record.id, browsers);
    return {
      cwd: snapshot.project,
      env: runnerEnvironment(record.env, {
        ...variables,
        ...this.runners.variables(record.env),
        NEMO_ROOT: snapshot.project,
        E2E_AUTH_DIR: this.authDirOf(record.env),
        ...(browsers.path === null
          ? {}
          : { PLAYWRIGHT_BROWSERS_PATH: browsers.path }),
      }),
      playwright: (args) =>
        this.runners.node(
          record.env,
          playwrightArgsOf(snapshot.nemoRoot, args)
        ),
      nemoRoot: snapshot.nemoRoot,
    };
  }

  release(runId: string): void {
    removeSnapshot(path.join(this.workDir, runId));
    const depsKey = this.runDeps.get(runId);
    if (depsKey !== undefined) {
      this.deps.release(depsKey);
      this.runDeps.delete(runId);
    }
    const browsers = this.runBrowsers.get(runId);
    if (browsers !== undefined) {
      this.browsers.release(browsers);
      this.runBrowsers.delete(runId);
    }
  }

  // A file of the commit's project (its path relative to the project's folder).
  async readFile(
    source: IRunSource | null,
    file: string
  ): Promise<string | null> {
    return source === null || source.sha === null
      ? null
      : this.repo.show(source.sha, inFolder(this.projectFolder, file));
  }

  async listFolder(
    source: IRunSource | null,
    folder: string
  ): Promise<string[]> {
    return source === null || source.sha === null
      ? []
      : this.repo.list(source.sha, inFolder(this.projectFolder, folder));
  }

  branches(): Promise<IBranch[]> {
    return this.repo.branches();
  }

  async forget(runIds: string[]): Promise<void> {
    await this.repo.unpin(runIds);
  }

  toolVariables(): Record<string, string> {
    return { E2E_AUTH_DIR: this.authDir };
  }

  // Snapshots no run uses, half-done package sets and browsers (the console stopped in the middle).
  tidy(keep: ReadonlySet<string>): void {
    this.deps.tidy();
    this.browsers.tidy();
    if (!fs.existsSync(this.workDir)) {
      return;
    }
    for (const name of fs.readdirSync(this.workDir)) {
      if (!keep.has(name)) {
        removeSnapshot(path.join(this.workDir, name));
      }
    }
  }

  commitUrl(): string | null {
    return this.page;
  }

  private shaOf(source: IRunSource): string {
    if (source.sha === null) {
      throw new HttpError(409, "this run has no commit to test");
    }
    return source.sha;
  }

  // A commit fit to run here: it speaks this console's protocol and knows the environment and
  // the profile.
  private async checkCommit(
    branch: string,
    sha: string,
    env: string,
    profile: string | null
  ): Promise<void> {
    const key = `${sha}|${env}|${profile}`;
    if (this.checked.has(key)) {
      return;
    }
    const commit = describeCommit({ ref: branch, sha });
    const configText = await this.projectConfig(sha);
    if (configText === null) {
      throw new HttpError(
        409,
        `${commit} has no ${inFolder(
          this.projectFolder,
          CONFIG_FILES[0]
        )} (QA_CONSOLE_GIT_PATH names the project's folder)`
      );
    }
    // The protocol of the nemo-qa the commit installs (its packages are installed once per lockfile).
    const protocol = await this.protocolAt(sha, commit);
    if (protocol.version !== OWN_PROTOCOL) {
      throw new HttpError(
        409,
        `${commit} writes console protocol ${protocol.version}; this console reads ${OWN_PROTOCOL}: use nemo-qa of the console's version`
      );
    }
    const config = branchConfigSchema.safeParse(parse(configText));
    if (!config.success || config.data.environments[env] === undefined) {
      throw new HttpError(409, `${commit} has no environment ${env}`);
    }
    if (profile !== null && config.data.profiles[profile] === undefined) {
      throw new HttpError(409, `${commit} has no profile ${profile}`);
    }
    this.checked.add(key);
  }

  private async list(
    sha: string,
    env: string,
    profile: string,
    stored: IResolvedStoredTest[],
    skills: IStoredSkillFile[]
  ): Promise<ICatalogTest[]> {
    const folder = path.join(
      this.workDir,
      `list-${crypto.randomBytes(4).toString("hex")}`
    );
    const snapshot = await this.snapshot(
      sha,
      folder,
      env,
      new AbortController().signal
    );
    try {
      // The store's tests and skills go inside the snapshot, removed with it.
      const placed = placeForListing(folder, stored, skills);
      return await listTests({
        cwd: snapshot.project,
        env: runnerEnvironment(env, {
          ...this.runners.variables(env),
          NEMO_ROOT: snapshot.project,
          E2E_ENV: env,
          E2E_PROFILE: profile,
          ...placed,
        }),
        playwright: (args) =>
          this.runners.node(env, playwrightArgsOf(snapshot.nemoRoot, args)),
      });
    } finally {
      removeSnapshot(folder);
      this.deps.release(snapshot.depsKey);
    }
  }

  // Where the runner of an environment keeps its sessions.
  private authDirOf(env: string): string {
    return this.runners.authDir(env) ?? this.authDir;
  }

  // The commit's project config: nemo.config.yaml, else the older e2e.config.yaml.
  private async projectConfig(sha: string): Promise<string | null> {
    for (const name of CONFIG_FILES) {
      const text = await this.repo.show(
        sha,
        inFolder(this.projectFolder, name)
      );
      if (text !== null) {
        return text;
      }
    }
    return null;
  }

  // The commit's lockfile and the package set it installs (acquired: release its key).
  private async packagesOf(
    sha: string,
    commit: string,
    signal: AbortSignal
  ): Promise<{ depsKey: string; modules: string; modulesFolder: string }> {
    const lockfile = await lockfileOf(
      (file) => this.repo.show(sha, file),
      this.projectFolder,
      commit
    );
    const manifestFile = inFolder(lockfile.folder, "package.json");
    const manifest = await this.repo.show(sha, manifestFile);
    if (manifest === null) {
      throw new HttpError(409, `${commit} has no ${manifestFile}`);
    }
    const depsKey = this.deps.keyOf(lockfile);
    const modules = await this.deps.acquire(
      depsKey,
      manifest,
      lockfile,
      signal
    );
    return { depsKey, modules, modulesFolder: lockfile.folder };
  }

  // The protocol of the nemo-qa a commit installs: read once per package set.
  private async protocolAt(
    sha: string,
    commit: string
  ): Promise<IEngineProtocol> {
    const packages = await this.packagesOf(
      sha,
      commit,
      new AbortController().signal
    );
    try {
      const known = this.protocols.get(packages.depsKey);
      if (known !== undefined) {
        return known;
      }
      const protocol = protocolOf(packages.modules, commit);
      this.protocols.set(packages.depsKey, protocol);
      return protocol;
    } finally {
      this.deps.release(packages.depsKey);
    }
  }

  // The commit's files with its packages, in a folder the runner of `env` may write in: the
  // package set it uses, its project's folder and the nemo-qa of that set (the one whose protocol
  // was checked).
  private async snapshot(
    sha: string,
    folder: string,
    env: string,
    signal: AbortSignal
  ): Promise<{ depsKey: string; project: string; nemoRoot: string }> {
    const commit = sha.slice(0, 7);
    const packages = await this.packagesOf(sha, commit, signal);
    try {
      await makeSnapshot(
        this.repo,
        sha,
        folder,
        {
          modules: packages.modules,
          modulesFolder: packages.modulesFolder,
          auth: this.authDirOf(env),
          projectFolder: this.projectFolder,
        },
        signal
      );
      this.runners.share(env, folder);
      const project = path.join(folder, this.projectFolder);
      const nemoRoot = installedNemo(packages.modules, commit);
      return { depsKey: packages.depsKey, project, nemoRoot };
    } catch (error) {
      removeSnapshot(folder);
      this.deps.release(packages.depsKey);
      throw error;
    }
  }
}

function gitOf(settings: IConsoleSettings): IGitSettings {
  if (settings.git === null) {
    throw new Error("a server console needs QA_CONSOLE_GIT_URL");
  }
  return settings.git;
}

const WORKSPACES: Record<
  IConsoleMode,
  (settings: IConsoleSettings, runners: IRunners) => IWorkspace
> = {
  local: () => new WorkingTree(),
  server: (settings, runners) =>
    new GitSnapshots(settings, gitOf(settings), runners),
};

export function createWorkspace(
  settings: IConsoleSettings,
  runners: IRunners
): IWorkspace {
  return WORKSPACES[settings.mode](settings, runners);
}
