import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { HttpError } from "../http-error";
import { DEPS_INSTALL_TIMEOUT_MS, DEPS_KEPT } from "../settings";
import type {
  ICommandResult,
  IDepsCaches,
  ILockfile,
  IPackageManager,
} from "../types";
import { runProgram, tailOf, type IProgramOptions } from "./commands";
import { InstallCache } from "./install-cache";
import { toolEnvironment } from "./runner-env";

// The packages of the commits a server console runs, shared by every commit with the same
// lockfile (<data dir>/deps/<manager>-<lock hash>-node<major>/node_modules). A commit's lockfile is
// pnpm's (pnpm-lock.yaml: `pnpm install --frozen-lockfile`) or npm's (package-lock.json: `npm ci`),
// both without the packages' scripts, found from the project's folder up to the repository's root:
// a project in a sub-folder of an app's repository may share the repository's lockfile (not a
// workspace's: the lockfile's folder's package.json is all that is installed). A set is installed
// once, and the DEPS_KEPT most recently used sets stay; sets that runs use are never removed.
// pnpm's store (<data dir>/pnpm-store) is on the same volume, so a set's files are hard links to
// it; tidy() drops what no set links to any more. npm keeps its cache in <data dir>/npm-cache.

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type IRunProgram = (
  program: string,
  args: string[],
  options: IProgramOptions
) => Promise<ICommandResult>;

interface IManagerRules {
  lockfile: string;
  // The install's command line, in a folder holding package.json and the lockfile.
  install: (caches: IDepsCaches) => { program: string; args: string[] };
}

const MANAGERS: Record<IPackageManager, IManagerRules> = {
  pnpm: {
    lockfile: "pnpm-lock.yaml",
    install: (caches) => ({
      program: "pnpm",
      args: [
        "install",
        "--frozen-lockfile",
        "--ignore-scripts",
        `--store-dir=${caches.pnpmStore}`,
        "--loglevel=error",
      ],
    }),
  },
  npm: {
    lockfile: "package-lock.json",
    install: (caches) => ({
      program: "npm",
      args: [
        "ci",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        `--cache=${caches.npmCache}`,
        "--loglevel=error",
      ],
    }),
  },
};

// The lockfiles the console installs, in the order a folder's are taken; a yarn lock is named in
// the refusal only.
const INSTALLED: readonly IPackageManager[] = ["pnpm", "npm"];
const REFUSED_LOCKFILES = ["yarn.lock"];

/** The folders from a project's (relative to the repository's root, "" the root) up to the root. */
export function foldersUp(projectPath: string): string[] {
  const parts = projectPath.split("/").filter((part) => part !== "");
  return parts
    .map((_part, index) => parts.slice(0, parts.length - index).join("/"))
    .concat("");
}

/** A file in a folder of the repository ("" its root), as git names it. */
export function inFolder(folder: string, file: string): string {
  return folder === "" ? file : `${folder}/${file}`;
}

function refusal(commit: string, found: string): HttpError {
  return new HttpError(
    409,
    `${commit}: the console installs pnpm-lock.yaml or package-lock.json; found ${found}`
  );
}

/**
 * The lockfile of a project at `projectPath` in a commit (`read`: a file of the commit, null when
 * it has none): the nearest from the project's folder up to the root. `commit` names it in a
 * refusal: one with only a yarn lock, or none at all, is not run.
 */
export async function lockfileOf(
  read: (file: string) => Promise<string | null>,
  projectPath: string,
  commit: string
): Promise<ILockfile> {
  for (const folder of foldersUp(projectPath)) {
    for (const manager of INSTALLED) {
      const file = inFolder(folder, MANAGERS[manager].lockfile);
      const text = await read(file);
      if (text !== null) {
        return { manager, folder, file, text };
      }
    }
    for (const name of REFUSED_LOCKFILES) {
      const file = inFolder(folder, name);
      if ((await read(file)) !== null) {
        throw refusal(commit, file);
      }
    }
  }
  throw refusal(commit, "none");
}

export class DepsCache {
  private readonly installs: InstallCache;
  // The store's prune: no install starts while it goes.
  private pruning: Promise<void> = Promise.resolve();

  constructor(
    directory: string,
    private readonly caches: IDepsCaches,
    private readonly run: IRunProgram = runProgram
  ) {
    this.installs = new InstallCache(directory, DEPS_KEPT, "packages");
  }

  /** The key of a lockfile's set (with its manager and the Node major it is installed for). */
  keyOf(lockfile: Pick<ILockfile, "manager" | "text">): string {
    const hash = crypto
      .createHash("sha256")
      .update(lockfile.text)
      .digest("hex");
    return `${lockfile.manager}-${hash.slice(0, 20)}-node${
      process.versions.node.split(".")[0]
    }`;
  }

  /** The node_modules of a lockfile, installed if missing; the set counts as used until release. */
  async acquire(
    key: string,
    packageJson: string,
    lockfile: Pick<ILockfile, "manager" | "text">,
    signal: AbortSignal
  ): Promise<string> {
    await this.pruning;
    const folder = await this.installs.acquire(key, (temporary) =>
      this.install(temporary, packageJson, lockfile, signal)
    );
    return path.join(folder, "node_modules");
  }

  release(key: string): void {
    this.installs.release(key);
  }

  tidy(): void {
    this.installs.tidy();
    if (fs.existsSync(this.caches.pnpmStore)) {
      this.pruning = this.prune().catch((error: unknown) => {
        console.error(`✗ Could not prune the pnpm store: ${messageOf(error)}`);
      });
    }
  }

  private async install(
    folder: string,
    packageJson: string,
    lockfile: Pick<ILockfile, "manager" | "text">,
    signal: AbortSignal
  ): Promise<void> {
    const rules = MANAGERS[lockfile.manager];
    fs.writeFileSync(path.join(folder, "package.json"), packageJson);
    fs.writeFileSync(path.join(folder, rules.lockfile), lockfile.text);
    const command = rules.install(this.caches);
    const result = await this.run(command.program, command.args, {
      cwd: folder,
      env: toolEnvironment(),
      signal,
      timeoutMs: DEPS_INSTALL_TIMEOUT_MS,
    });
    if (result.code !== 0) {
      throw new Error(
        `${command.program} ${command.args[0]} failed: ${tailOf(
          result.stderr || result.stdout
        )}`
      );
    }
  }

  // Removes the store's packages that no set links to (sets the cache removed).
  private async prune(): Promise<void> {
    const store = this.caches.pnpmStore;
    const result = await this.run(
      "pnpm",
      ["store", "prune", `--store-dir=${store}`, "--loglevel=error"],
      {
        cwd: path.dirname(store),
        env: toolEnvironment(),
        timeoutMs: DEPS_INSTALL_TIMEOUT_MS,
      }
    );
    if (result.code !== 0) {
      throw new Error(tailOf(result.stderr || result.stdout));
    }
  }
}
