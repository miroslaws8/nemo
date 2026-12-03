import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildEnvironment } from "./environment";
import { loadTestSuites } from "./loader";

test("E2E_TEST_FILE loads only that file, wherever it is", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "draft-"));
  const file = path.join(folder, "draft.test.yaml");
  fs.writeFileSync(
    file,
    [
      "suite: A draft",
      "tier: smoke",
      "tests:",
      "  - name: opens",
      "    steps:",
      "      - goto: /",
    ].join("\n")
  );
  const demo = buildEnvironment("demo");
  try {
    process.env.E2E_TEST_FILE = file;
    const suites = loadTestSuites(demo);
    assert.deepEqual(
      suites.map((suite) => suite.suite),
      ["A draft"]
    );
  } finally {
    delete process.env.E2E_TEST_FILE;
  }
  assert.ok(loadTestSuites(demo).length > 1);
});

test("explore in a tier that does not allow it is refused, naming the tier", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "explore-"));
  const file = path.join(folder, "explore.test.yaml");
  fs.writeFileSync(
    file,
    [
      "suite: Explores in smoke",
      "tier: smoke",
      "tests:",
      "  - name: looks around",
      "    steps:",
      "      - goto: /",
      "      - explore: Look at the home page.",
    ].join("\n")
  );
  const demo = buildEnvironment("demo");
  try {
    process.env.E2E_TEST_FILE = file;
    assert.throws(
      () => loadTestSuites(demo),
      /tier "smoke" does not allow explore \(set tiers\.smoke\.explore: true\)/
    );
  } finally {
    delete process.env.E2E_TEST_FILE;
  }
});

function storedFolder(
  files: Record<string, string>,
  versions: Record<string, number>
): string {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "stored-"));
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    fs.writeFileSync(path.join(folder, file), text);
  }
  fs.writeFileSync(
    path.join(folder, "stored-tests.json"),
    JSON.stringify(
      Object.entries(versions).map(([file, version]) => ({
        path: file,
        version,
      }))
    )
  );
  return folder;
}

const STORED_SUITE = (suite: string, tier = "smoke"): string =>
  [
    `suite: ${suite}`,
    `tier: ${tier}`,
    "tests:",
    "  - name: opens",
    "    steps:",
    "      - goto: /",
  ].join("\n");

function withStored<TResult>(folder: string, run: () => TResult): TResult {
  process.env.E2E_STORED_TESTS = folder;
  try {
    return run();
  } finally {
    delete process.env.E2E_STORED_TESTS;
  }
}

test("stored tests in the environment's folder are listed beside the repository's", () => {
  const folder = storedFolder(
    { "demo/stored-one.test.yaml": STORED_SUITE("Stored one") },
    { "demo/stored-one.test.yaml": 3 }
  );
  const demo = buildEnvironment("demo");
  const repoCount = loadTestSuites(demo).length;
  const suites = withStored(folder, () => loadTestSuites(demo));
  assert.equal(suites.length, repoCount + 1);
  const stored = suites.find((suite) => suite.suite === "Stored one");
  assert.equal(stored?.file, "store:demo/stored-one.test.yaml@v3");
  assert.equal(stored?.storedVersion, 3);
  assert.equal(stored?.loadError, null);
});

test("a stored file outside the environment's folder is not listed", () => {
  const folder = storedFolder(
    { "staging/elsewhere.test.yaml": STORED_SUITE("Elsewhere") },
    { "staging/elsewhere.test.yaml": 1 }
  );
  const suites = withStored(folder, () =>
    loadTestSuites(buildEnvironment("demo"))
  );
  assert.equal(
    suites.some((suite) => suite.suite === "Elsewhere"),
    false
  );
});

test("a stored path replaces the repository file of the same path", () => {
  const folder = storedFolder(
    { "demo/landing.test.yaml": STORED_SUITE("Landing, stored") },
    { "demo/landing.test.yaml": 2 }
  );
  const suites = withStored(folder, () =>
    loadTestSuites(buildEnvironment("demo"))
  );
  const names = suites.map((suite) => suite.suite);
  assert.ok(names.includes("Landing, stored"));
  assert.equal(names.includes("Landing on a phone"), false);
});

test("a stored file that does not load is one failing suite; the others still load", () => {
  const folder = storedFolder(
    {
      "demo/broken.test.yaml": "suite: Broken\ntier: smoke\ntests: [ unclosed",
      "demo/fine.test.yaml": STORED_SUITE("Fine"),
    },
    { "demo/broken.test.yaml": 4, "demo/fine.test.yaml": 1 }
  );
  const suites = withStored(folder, () =>
    loadTestSuites(buildEnvironment("demo"))
  );
  const broken = suites.find(
    (suite) => suite.file === "store:demo/broken.test.yaml@v4"
  );
  assert.ok(broken !== undefined);
  assert.equal(broken.suite, "stored test demo/broken.test.yaml");
  assert.equal(broken.tier, "smoke");
  assert.ok((broken.loadError ?? "").length > 0);
  assert.equal(broken.cases.length, 1);
  assert.ok(suites.some((suite) => suite.suite === "Fine"));
});

test("without E2E_STORED_TESTS nothing changes", () => {
  delete process.env.E2E_STORED_TESTS;
  const suites = loadTestSuites(buildEnvironment("demo"));
  assert.ok(suites.every((suite) => !suite.file.startsWith("store:")));
});

test("a stored test whose suite and test title clash with another test fails alone", () => {
  const folder = storedFolder(
    {
      "demo/copy.test.yaml": [
        "suite: Landing on a phone",
        "tier: smoke",
        "tests:",
        "  - name: opens with its headline and a way to book a demo",
        "    steps:",
        "      - goto: /",
      ].join("\n"),
    },
    { "demo/copy.test.yaml": 1 }
  );
  const suites = withStored(folder, () =>
    loadTestSuites(buildEnvironment("demo"))
  );
  const copy = suites.find(
    (suite) => suite.file === "store:demo/copy.test.yaml@v1"
  );
  assert.match(
    copy?.loadError ?? "",
    /same suite and test title as tests\/demo\/landing\.test\.yaml/
  );
  assert.equal(copy?.suite, "stored test demo/copy.test.yaml");
});

test("a stored test with only: fails alone", () => {
  const folder = storedFolder(
    {
      "demo/focus.test.yaml": [
        "suite: Focused",
        "tier: smoke",
        "tests:",
        "  - name: opens",
        "    only: true",
        "    steps:",
        "      - goto: /",
      ].join("\n"),
    },
    { "demo/focus.test.yaml": 1 }
  );
  const suites = withStored(folder, () =>
    loadTestSuites(buildEnvironment("demo"))
  );
  const focus = suites.find(
    (suite) => suite.file === "store:demo/focus.test.yaml@v1"
  );
  assert.match(focus?.loadError ?? "", /only/);
  assert.ok(
    suites.every((suite) => suite.cases.every((testCase) => !testCase.only))
  );
});

test("each.from outside the repository is refused", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "rows-"));
  const file = path.join(folder, "rows.test.yaml");
  fs.writeFileSync(
    file,
    [
      "suite: Rows",
      "tier: smoke",
      "each:",
      "  as: row",
      "  from: ../../../../../../etc/hosts",
      "tests:",
      "  - name: opens ${row.name}",
      "    steps:",
      "      - goto: /",
    ].join("\n")
  );
  try {
    process.env.E2E_TEST_FILE = file;
    assert.throws(
      () => loadTestSuites(buildEnvironment("demo")),
      /outside the repository/
    );
  } finally {
    delete process.env.E2E_TEST_FILE;
  }
});
