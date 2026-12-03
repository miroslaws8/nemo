import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildEnvironment } from "./environment";
import { loadTestSuites, parseTestSuite } from "./loader";
import { E2E_ROOT } from "./paths";
import { caseTags } from "./step-tree";
import { loadTemplates } from "./templates";
import type { IAgentSkillLookup } from "./types";
import { parseYamlText } from "./yaml-document";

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

const AGENT_SUITE = (tier: string, skill = "qa-landing-mobile"): string =>
  [
    "suite: Agent",
    `tier: ${tier}`,
    "tests:",
    "  - name: looks around",
    "    steps:",
    "      - goto: /",
    `      - agent: ${skill}`,
  ].join("\n");

const REPO_SKILL = fs.readFileSync(
  path.join(E2E_ROOT, "hermes", "skills", "qa-landing-mobile", "skill.yaml"),
  "utf8"
);

function lookupOf(yaml: string): IAgentSkillLookup {
  return (name) =>
    name === "qa-writer"
      ? { name, origin: "store", version: 1, yaml, folder: null }
      : null;
}

test("agent in a tier without agent: true is refused naming the tier", () => {
  assert.throws(
    () =>
      parseTestSuite(
        "tests/demo/agent.test.yaml",
        parseYamlText(AGENT_SUITE("smoke"), "agent"),
        buildEnvironment("demo")
      ),
    /tests\/demo\/agent\.test\.yaml: tier "smoke" does not allow agent \(set tiers\.smoke\.agent: true\)/
  );
});

test("an unknown skill is refused", () => {
  assert.throws(
    () =>
      parseTestSuite(
        "tests/demo/agent.test.yaml",
        parseYamlText(AGENT_SUITE("ai", "qa-nowhere"), "agent"),
        buildEnvironment("demo"),
        lookupOf(REPO_SKILL)
      ),
    /tests\/demo\/agent\.test\.yaml:7: agent: no skill qa-nowhere/
  );
  assert.equal(
    parseTestSuite(
      "tests/demo/agent.test.yaml",
      parseYamlText(AGENT_SUITE("ai"), "agent"),
      buildEnvironment("demo")
    ).cases.length,
    1
  );
});

test("a test whose agent step names a skill unavailable in this run still loads (the step fails when it runs)", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "stored-skills-"));
  fs.writeFileSync(
    path.join(folder, "stored-skills.json"),
    JSON.stringify([{ name: "qa-gone", version: 3, unavailable: true }])
  );
  const before = process.env.E2E_STORED_SKILLS;
  process.env.E2E_STORED_SKILLS = folder;
  try {
    assert.equal(
      parseTestSuite(
        "tests/demo/agent.test.yaml",
        parseYamlText(AGENT_SUITE("ai", "qa-gone"), "agent"),
        buildEnvironment("demo")
      ).cases.length,
      1
    );
  } finally {
    if (before === undefined) {
      delete process.env.E2E_STORED_SKILLS;
    } else {
      process.env.E2E_STORED_SKILLS = before;
    }
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("a creates_data skill is refused", () => {
  const writer = REPO_SKILL.replace(
    "safety: read_only",
    "safety: creates_data\nside_effects: a draft quiz titled with QA_DATA_PREFIX"
  );
  assert.throws(
    () =>
      parseTestSuite(
        "tests/demo/agent.test.yaml",
        parseYamlText(AGENT_SUITE("ai", "qa-writer"), "agent"),
        buildEnvironment("demo"),
        lookupOf(writer)
      ),
    /agent: qa-writer creates data \(safety: creates_data\)/
  );
});

const INLINE_SUITE = (tier: string, agent: string[]): string =>
  [
    "suite: Agent",
    `tier: ${tier}`,
    "tests:",
    "  - name: looks around",
    "    steps:",
    "      - goto: /",
    "      - agent:",
    ...agent.map((line) => `          ${line}`),
  ].join("\n");

test("an inline agent step loads in a tier with agent: true, and needs no skill", () => {
  const suite = parseTestSuite(
    "tests/demo/agent.test.yaml",
    parseYamlText(
      INLINE_SUITE("ai", [
        "do:",
        "  - Scroll the whole page",
        "fail_if: a page scrolls sideways",
        "checks:",
        "  - Is every price readable?",
      ]),
      "agent"
    ),
    buildEnvironment("demo"),
    () => null
  );
  assert.equal(suite.cases.length, 1);
  assert.deepEqual(caseTags(suite.cases[0].steps, loadTemplates()), [
    "@agent-step",
  ]);
});

test("an inline agent step in a tier without agent: true is refused naming the tier", () => {
  assert.throws(
    () =>
      parseTestSuite(
        "tests/demo/agent.test.yaml",
        parseYamlText(INLINE_SUITE("smoke", ["do: Look"]), "agent"),
        buildEnvironment("demo")
      ),
    /tier "smoke" does not allow agent/
  );
});

test("an inline agent step's mistakes are refused at its line, by field", () => {
  const refused = (agent: string[], message: RegExp): void =>
    assert.throws(
      () =>
        parseTestSuite(
          "tests/demo/agent.test.yaml",
          parseYamlText(INLINE_SUITE("ai", agent), "agent"),
          buildEnvironment("demo")
        ),
      message
    );
  refused(
    ["do: Look", "safety: creates_data"],
    /agent\.test\.yaml:7.*read_only or records_activity/s
  );
  refused(
    ["do: Look", "safety: records_activity"],
    /agent\.test\.yaml:7.*side_effects/s
  );
  refused(["do: Look", "fail_iff: x"], /agent\.test\.yaml:7.*fail_iff/s);
  refused(["fail_if: x"], /agent\.test\.yaml:7.*one of them/s);
});
