import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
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

// Whether a parsed YAML node holds an `agent` step written in the test (an object with `do`).
function holdsInlineAgent(node: unknown): boolean {
  if (Array.isArray(node)) {
    return node.some(holdsInlineAgent);
  }
  if (typeof node !== "object" || node === null) {
    return false;
  }
  const entries = Object.entries(node);
  return entries.some(
    ([key, value]) =>
      (key === "agent" &&
        typeof value === "object" &&
        value !== null &&
        "do" in value) ||
      holdsInlineAgent(value)
  );
}

/** Whether a test's text has an agent step written in it (`agent: { do: … }`); unreadable: no. */
export function hasInlineAgentStep(text: string): boolean {
  try {
    return holdsInlineAgent(parse(text));
  } catch {
    return false;
  }
}

// Whether a parsed YAML node holds an `agent` step with `crystallize: true`.
function holdsCrystallize(node: unknown): boolean {
  if (Array.isArray(node)) {
    return node.some(holdsCrystallize);
  }
  if (typeof node !== "object" || node === null) {
    return false;
  }
  return Object.entries(node).some(
    ([key, value]) =>
      (key === "agent" &&
        typeof value === "object" &&
        value !== null &&
        "crystallize" in value &&
        value.crystallize === true) ||
      holdsCrystallize(value)
  );
}

/** Whether a test's text has an agent step that crystallizes (`crystallize: true`); unreadable: no. */
export function hasCrystallizeStep(text: string): boolean {
  try {
    return holdsCrystallize(parse(text));
  } catch {
    return false;
  }
}

/**
 * What the run takes, without the tests a commit's engine cannot load (an agent step written in
 * the test, or one that crystallizes, before its engine knew them: they would fail as files that
 * do not load).
 */
export function storedTestsOfRun(input: {
  parentTests: { path: string; version: number | null }[] | null;
  supportsStored: boolean;
  supportsInlineAgent: boolean;
  supportsCrystallize: boolean;
  resolve: () => IResolvedStoredTest[];
  yamlOf: (testPath: string, version: number) => string | null;
}): { tests: IResolvedStoredTest[]; skipped: string | null } {
  const decided = storedTestsTaken(input);
  const gates = [
    {
      supported: input.supportsInlineAgent,
      needs: hasInlineAgentStep,
      what: "an agent step written in the test",
    },
    {
      supported: input.supportsCrystallize,
      needs: hasCrystallizeStep,
      what: "an agent step that crystallizes (crystallize: true)",
    },
  ];
  const refused = gates.flatMap((gate) => {
    const tests = gate.supported
      ? []
      : decided.tests.filter((test) => gate.needs(test.yaml));
    return tests.length === 0
      ? []
      : [
          {
            tests,
            why: `these stored tests have ${
              gate.what
            }, which this branch's engine cannot run (merge develop into it): ${tests
              .map((test) => test.path)
              .join(", ")}`,
          },
        ];
  });
  if (refused.length === 0) {
    return decided;
  }
  const left = refused.map((gate) => gate.why).join("; ");
  return {
    tests: decided.tests.filter(
      (test) => !refused.some((gate) => gate.tests.includes(test))
    ),
    skipped: decided.skipped === null ? left : `${decided.skipped}; ${left}`,
  };
}

/**
 * What the run takes: its parent's versions (a retry), read from the store — never from the
 * parent's run folder, which branch code may have changed — none (a commit before the store), or
 * what the store resolves.
 */
function storedTestsTaken(input: {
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
