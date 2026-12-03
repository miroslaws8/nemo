import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  placeStoredTests,
  readPlacedStoredTests,
  storedListHash,
  storedTestsOfRun,
} from "./stored-tests.ts";

const TESTS = [
  { path: "demo/a.test.yaml", version: 2, yaml: "suite: a\n" },
  { path: "regression/quizzes/b.test.yaml", version: 1, yaml: "suite: b\n" },
];

function runDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "run-"));
}

describe("stored tests of a run", () => {
  it("are placed under stored-tests/ with their manifest", () => {
    const dir = runDir();
    const folder = placeStoredTests(dir, TESTS);
    assert.equal(folder, path.join(dir, "stored-tests"));
    assert.equal(
      fs.readFileSync(
        path.join(folder, "regression/quizzes/b.test.yaml"),
        "utf8"
      ),
      "suite: b\n"
    );
    assert.deepEqual(
      JSON.parse(
        fs.readFileSync(path.join(folder, "stored-tests.json"), "utf8")
      ),
      [
        { path: "demo/a.test.yaml", version: 2 },
        { path: "regression/quizzes/b.test.yaml", version: 1 },
      ]
    );
    assert.deepEqual(readPlacedStoredTests(dir), TESTS);
  });

  it("a retry takes its parent's tests, not the store's newer ones", () => {
    const parent = runDir();
    placeStoredTests(parent, TESTS);
    const decided = storedTestsOfRun({
      parentRunDir: parent,
      supportsStored: true,
      resolve: () => [
        { path: "demo/a.test.yaml", version: 3, yaml: "suite: newer\n" },
      ],
    });
    assert.deepEqual(decided, { tests: TESTS, skipped: null });
  });

  it("a commit that predates the store gets none, and says so", () => {
    const decided = storedTestsOfRun({
      parentRunDir: null,
      supportsStored: false,
      resolve: () => TESTS,
    });
    assert.deepEqual(decided.tests, []);
    assert.match(decided.skipped ?? "", /older than the test store/);
  });

  it("a new run takes what the store resolves", () => {
    const decided = storedTestsOfRun({
      parentRunDir: null,
      supportsStored: true,
      resolve: () => TESTS,
    });
    assert.deepEqual(decided, { tests: TESTS, skipped: null });
  });

  it("the list's hash changes with a version", () => {
    assert.notEqual(
      storedListHash(TESTS),
      storedListHash([{ ...TESTS[0], version: 3 }, TESTS[1]])
    );
    assert.equal(storedListHash([]), "none");
  });
});
