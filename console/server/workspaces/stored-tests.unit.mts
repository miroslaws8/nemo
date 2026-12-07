import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  hasInlineAgentStep,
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

const INLINE = [
  "suite: looks",
  "tier: ai",
  "tests:",
  "  - name: looks",
  "    steps:",
  "      - goto: /",
  "      - agent:",
  "          do: Scroll the page",
].join("\n");

describe("stored tests of a run", () => {
  it("an agent step written in the test is found; one naming a skill is not", () => {
    assert.equal(hasInlineAgentStep(INLINE), true);
    assert.equal(
      hasInlineAgentStep(
        INLINE.replace(/agent:\n.*$/s, "agent: qa-landing-mobile")
      ),
      false
    );
    assert.equal(
      hasInlineAgentStep(
        "tests:\n  - name: x\n    steps:\n      - repeat:\n          steps:\n            - agent: { do: Look }\n"
      ),
      true
    );
    assert.equal(hasInlineAgentStep("tests: [unclosed"), false);
  });

  it("a commit whose engine predates inline agent steps gets the stored tests without them, and says which", () => {
    const decided = storedTestsOfRun({
      parentTests: null,
      supportsStored: true,
      supportsInlineAgent: false,
      supportsCrystallize: true,
      resolve: () => [
        ...TESTS,
        { path: "demo/looks.test.yaml", version: 1, yaml: INLINE },
      ],
      yamlOf: () => null,
    });
    assert.deepEqual(decided.tests, TESTS);
    assert.match(
      decided.skipped ?? "",
      /agent step written in the test.*merge develop.*demo\/looks\.test\.yaml/
    );
  });

  it("a commit whose engine does not crystallize does not get a test whose agent step does", () => {
    const crystallizing =
      "suite: S\ntier: ai\ntests:\n  - name: T\n    steps:\n      - agent: { skill: qa-landing-mobile, crystallize: true }\n";
    const decided = storedTestsOfRun({
      parentTests: null,
      supportsStored: true,
      supportsInlineAgent: true,
      supportsCrystallize: false,
      resolve: () => [
        ...TESTS,
        { path: "demo/kept.test.yaml", version: 1, yaml: crystallizing },
      ],
      yamlOf: () => null,
    });
    assert.deepEqual(decided.tests, TESTS);
    assert.match(
      decided.skipped ?? "",
      /crystallize: true.*merge develop.*demo\/kept\.test\.yaml/
    );
  });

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
      supportsInlineAgent: true,
      supportsCrystallize: true,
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
      supportsInlineAgent: true,
      supportsCrystallize: true,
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
      supportsInlineAgent: true,
      supportsCrystallize: true,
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
