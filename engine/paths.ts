import fs from "node:fs";
import path from "node:path";

// Two roots. The package (nemo-qa, wherever it is installed) holds the engine, the scaffolds and
// Hermes's shared files; the project (the user's folder with nemo.config.yaml) holds the config,
// the tests, templates, data, skills, .env, .auth and reports. The project is found lazily:
// `nemo init` runs where there is no project yet.

/** The config file names, in order of preference: e2e.config.yaml is the older name. */
export const CONFIG_FILES = ["nemo.config.yaml", "e2e.config.yaml"] as const;

/** The list of a stored-tests folder (E2E_STORED_TESTS): each test's path and version. */
export const STORED_TESTS_MANIFEST = "stored-tests.json";

// The folder holding the package's package.json, upward from this file: the same from the source
// (engine/) and from the build (dist/engine/). Its real path, so a linked install resolves once.
function findPackageRoot(start: string): string {
  let folder = start;
  for (;;) {
    if (fs.existsSync(path.join(folder, "package.json"))) {
      return fs.realpathSync(folder);
    }
    const parent = path.dirname(folder);
    if (parent === folder) {
      throw new Error(`no package.json above ${start}`);
    }
    folder = parent;
  }
}

export const PACKAGE_ROOT: string = findPackageRoot(__dirname);

/** A path inside the installed package. */
export function packagePath(...parts: string[]): string {
  return path.join(PACKAGE_ROOT, ...parts);
}

export class NoProjectError extends Error {
  constructor(cwd: string) {
    super(`no nemo.config.yaml here or above (${cwd}): run \`npx nemo init\``);
    this.name = "NoProjectError";
  }
}

function holdsConfig(folder: string): boolean {
  return CONFIG_FILES.some((name) => fs.existsSync(path.join(folder, name)));
}

/**
 * The project's root: NEMO_ROOT when it is set, else the nearest folder from `start` upward that
 * holds a config file; null when there is none up to the filesystem's root.
 */
export function findProjectRoot(
  start: string,
  env: NodeJS.ProcessEnv
): string | null {
  const named = env.NEMO_ROOT?.trim() ?? "";
  if (named !== "") {
    return path.resolve(start, named);
  }
  let folder = path.resolve(start);
  for (;;) {
    if (holdsConfig(folder)) {
      return folder;
    }
    const parent = path.dirname(folder);
    if (parent === folder) {
      return null;
    }
    folder = parent;
  }
}

let cachedProjectRoot: string | null = null;

/** The project this process works in (cached); NoProjectError when there is none. */
export function projectRoot(): string {
  if (cachedProjectRoot !== null) {
    return cachedProjectRoot;
  }
  const found = findProjectRoot(process.cwd(), process.env);
  if (found === null) {
    throw new NoProjectError(process.cwd());
  }
  cachedProjectRoot = found;
  return found;
}

/** The project's root, or null when this process runs outside a project. */
export function projectRootOrNull(): string | null {
  try {
    return projectRoot();
  } catch (error) {
    if (error instanceof NoProjectError) {
      return null;
    }
    throw error;
  }
}

/** A path inside the project. */
export function projectPath(...parts: string[]): string {
  return path.join(projectRoot(), ...parts);
}

/** The project's config file: nemo.config.yaml, else an existing e2e.config.yaml. */
export function configPath(root: string = projectRoot()): string {
  const existing = CONFIG_FILES.map((name) => path.join(root, name)).find(
    (file) => fs.existsSync(file)
  );
  return existing ?? path.join(root, CONFIG_FILES[0]);
}

/** The folder of the console's stored tests for this run (E2E_STORED_TESTS), or null. */
export function storedTestsFolder(): string | null {
  const folder = process.env.E2E_STORED_TESTS?.trim() ?? "";
  return folder === "" ? null : path.resolve(projectRoot(), folder);
}

/** The project's tests/ folder. */
export function testsDirectory(): string {
  return projectPath("tests");
}
