import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  placeStoredTests,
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
  });

  it("a retry takes its parent's versions from the store, never from the run folder", () => {
    const decided = storedTestsOfRun({
      parentTests: [
        { path: "demo/a.test.yaml", version: 2 },
        { path: "../escape.test.yaml", version: 1 },
        { path: "demo/gone.test.yaml", version: 4 },
      ],
      supportsStored: true,
      resolve: () => [
        { path: "demo/a.test.yaml", version: 3, yaml: "suite: newer\n" },
      ],
      yamlOf: (testPath, version) =>
        testPath === "demo/a.test.yaml" && version === 2 ? "suite: a\n" : null,
    });
    assert.deepEqual(decided.tests, [
      { path: "demo/a.test.yaml", version: 2, yaml: "suite: a\n" },
    ]);
    assert.match(decided.skipped ?? "", /demo\/gone\.test\.yaml v4/);
  });

  it("placing refuses a folder that is there already (a branch's own stored-tests entry)", () => {
    const dir = runDir();
    fs.symlinkSync(os.tmpdir(), path.join(dir, "stored-tests"));
    assert.throws(() => placeStoredTests(dir, TESTS), /already/);
  });

  it("a commit that predates the store gets none, and says so", () => {
    const decided = storedTestsOfRun({
      parentTests: null,
      supportsStored: false,
      resolve: () => TESTS,
      yamlOf: () => null,
    });
    assert.deepEqual(decided.tests, []);
    assert.match(decided.skipped ?? "", /older than the test store/);
  });

  it("a new run takes what the store resolves", () => {
    const decided = storedTestsOfRun({
      parentTests: null,
      supportsStored: true,
      resolve: () => TESTS,
      yamlOf: () => null,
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
