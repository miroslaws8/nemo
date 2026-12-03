import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { STORED_TESTS_MANIFEST } from "../../../engine/paths";
import type { IResolvedStoredTest } from "../types";

// A run's tests from the console's store (docs/guide.md → Test store): written into the run's
// folder, stored-tests/<path> and stored-tests.json, which the run's engine reads
// (E2E_STORED_TESTS). The run never reads the store; a retry takes its parent's files, so it runs
// the versions its parent ran whatever the store holds now.

export const STORED_TESTS_DIR = "stored-tests";

function isLink(file: string): boolean {
  try {
    return fs.lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Writes the tests into <runDir>/stored-tests (with the manifest); the folder. */
export function placeStoredTests(
  runDir: string,
  tests: IResolvedStoredTest[]
): string {
  const folder = path.join(runDir, STORED_TESTS_DIR);
  // Only into a folder made here: never through one a branch put there (a link elsewhere).
  if (fs.existsSync(folder) || isLink(folder)) {
    throw new Error(
      `${folder} is there already: stored tests go into a new folder only`
    );
  }
  fs.mkdirSync(folder, { recursive: true });
  for (const test of tests) {
    const file = path.resolve(folder, test.path);
    if (!file.startsWith(`${folder}${path.sep}`)) {
      throw new Error(`${test.path} is not a path under tests/`);
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, test.yaml);
  }
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(
    path.join(folder, STORED_TESTS_MANIFEST),
    `${JSON.stringify(
      tests.map(({ path: testPath, version }) => ({ path: testPath, version }))
    )}\n`
  );
  return folder;
}

// A stored test's path under tests/ (as the store checks it): nothing that climbs out.
const STORED_TEST_PATH =
  /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*)*\.test\.yaml$/;

/**
 * What the run takes: its parent's versions (a retry), read from the store — never from the
 * parent's run folder, which branch code may have changed — none (a commit before the store), or
 * what the store resolves.
 */
export function storedTestsOfRun(input: {
  parentTests: { path: string; version: number | null }[] | null;
  supportsStored: boolean;
  resolve: () => IResolvedStoredTest[];
  yamlOf: (testPath: string, version: number) => string | null;
}): { tests: IResolvedStoredTest[]; skipped: string | null } {
  if (input.parentTests !== null) {
    const tests: IResolvedStoredTest[] = [];
    const gone: string[] = [];
    for (const entry of input.parentTests) {
      const yaml =
        entry.version === null || !STORED_TEST_PATH.test(entry.path)
          ? null
          : input.yamlOf(entry.path, entry.version);
      if (yaml === null || entry.version === null) {
        gone.push(`${entry.path} v${entry.version ?? "-"}`);
      } else {
        tests.push({ path: entry.path, version: entry.version, yaml });
      }
    }
    return {
      tests,
      skipped:
        gone.length === 0
          ? null
          : `these stored tests of the run it retries are no longer in the store: ${gone.join(
              ", "
            )}`,
    };
  }
  if (!input.supportsStored) {
    return {
      tests: [],
      skipped:
        "this branch is older than the test store: its stored tests did not run (merge develop into it)",
    };
  }
  return { tests: input.resolve(), skipped: null };
}

/** A short hash of what the tests are (paths and versions), for a listing's cache; "none" for none. */
export function storedListHash(tests: IResolvedStoredTest[]): string {
  if (tests.length === 0) {
    return "none";
  }
  return crypto
    .createHash("sha256")
    .update(tests.map((test) => `${test.path}@${test.version}`).join("\n"))
    .digest("hex")
    .slice(0, 12);
}
