import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { STORED_TESTS_MANIFEST } from "../../../engine/paths";
import type { IResolvedStoredTest } from "../types";

// A run's tests from the console's store (docs/guide.md → Test store): written into the run's
// folder, stored-tests/<path> and stored-tests.json, which the run's engine reads
// (E2E_STORED_TESTS). The run never reads the store; a retry takes its parent's files, so it runs
// the versions its parent ran whatever the store holds now.

export const STORED_TESTS_DIR = "stored-tests";

const manifestSchema = z.array(
  z.object({
    path: z.string(),
    version: z.number().int().positive().nullable(),
  })
);

/** Writes the tests into <runDir>/stored-tests (with the manifest); the folder. */
export function placeStoredTests(
  runDir: string,
  tests: IResolvedStoredTest[]
): string {
  const folder = path.join(runDir, STORED_TESTS_DIR);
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

/** The tests a run's folder holds (its stored-tests/); [] when it has none. */
export function readPlacedStoredTests(runDir: string): IResolvedStoredTest[] {
  const folder = path.join(runDir, STORED_TESTS_DIR);
  const manifest = path.join(folder, STORED_TESTS_MANIFEST);
  if (!fs.existsSync(manifest)) {
    return [];
  }
  const parsed = manifestSchema.safeParse(
    JSON.parse(fs.readFileSync(manifest, "utf8"))
  );
  if (!parsed.success) {
    return [];
  }
  return parsed.data.flatMap((entry) => {
    const file = path.join(folder, entry.path);
    return fs.existsSync(file)
      ? [{ ...entry, yaml: fs.readFileSync(file, "utf8") }]
      : [];
  });
}

/** What the run takes: its parent's (a retry), none (a commit before the store), or the store's. */
export function storedTestsOfRun(input: {
  parentRunDir: string | null;
  supportsStored: boolean;
  resolve: () => IResolvedStoredTest[];
}): { tests: IResolvedStoredTest[]; skipped: string | null } {
  if (input.parentRunDir !== null) {
    return { tests: readPlacedStoredTests(input.parentRunDir), skipped: null };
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
