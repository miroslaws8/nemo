import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { E2E_ROOT } from "../../../engine/paths.ts";
import { hasRole, TEST_EDITOR, TEST_PROMOTER } from "../../shared/access.ts";
import { ConsoleSkills, WorkingTreeSkills } from "../skills/skill-stores.ts";
import { checkTest } from "./test-check.ts";
import { TestBook } from "./test-book.ts";
import { ConsoleTests } from "./test-stores.ts";

const GOOD = [
  "suite: Pricing",
  "tier: smoke",
  "tests:",
  "  - name: opens",
  "    steps:",
  "      - goto: /pricing",
].join("\n");

// A console without skills of its own: agent steps name the repo's.
const NO_STORED_SKILLS = new WorkingTreeSkills();

const AGENT_STEP =
  "\n      - agent: { do: Open the menu, fail_if: It does not open }\n";

// The branch's files: each path with its text (null: GOOD), read as the list asks.
function book(
  repoFiles: string[] | Record<string, string> = [],
  sha: string | null = null
): { book: TestBook; reads: string[] } {
  const store = new ConsoleTests(
    fs.mkdtempSync(path.join(os.tmpdir(), "book-"))
  );
  const texts: Record<string, string> = Array.isArray(repoFiles)
    ? Object.fromEntries(repoFiles.map((file) => [file, GOOD]))
    : repoFiles;
  const reads: string[] = [];
  return {
    book: new TestBook(
      store,
      {
        files: async () => ({
          paths: Object.keys(texts),
          sha,
          read: async (file: string) => {
            reads.push(file);
            return texts[file] ?? null;
          },
        }),
      },
      NO_STORED_SKILLS
    ),
    reads,
  };
}

describe("checking a test", () => {
  it("a YAML error is reported at its line", () => {
    const check = checkTest(
      "demo/x.test.yaml",
      "suite: X\ntier: smoke\ntests: [ unclosed\n",
      NO_STORED_SKILLS
    );
    assert.equal(check.problems[0]?.severity, "error");
    assert.equal(typeof check.problems[0]?.line, "number");
  });

  it("only: is refused: it would narrow every run to one test", () => {
    const check = checkTest(
      "demo/x.test.yaml",
      GOOD.replace("  - name: opens\n", "  - name: opens\n    only: true\n"),
      NO_STORED_SKILLS
    );
    assert.match(check.problems[0]?.message ?? "", /only/);
  });

  it("agent in a smoke tier is refused with the tier's message", () => {
    const check = checkTest(
      "demo/x.test.yaml",
      `${GOOD}\n      - agent: qa-landing-mobile\n`,
      NO_STORED_SKILLS
    );
    assert.match(
      check.problems[0]?.message ?? "",
      /tier "smoke" does not allow agent \(set tiers\.smoke\.agent: true\)/
    );
  });

  it("a good test has no problems", () => {
    assert.deepEqual(
      checkTest("demo/x.test.yaml", GOOD, NO_STORED_SKILLS).problems,
      []
    );
  });

  it("check accepts an agent step naming a skill only the store has", async () => {
    const skills = new ConsoleSkills(
      fs.mkdtempSync(path.join(os.tmpdir(), "skills-"))
    );
    await skills.add(
      "qa-store-only",
      fs.readFileSync(
        path.join(
          E2E_ROOT,
          "hermes",
          "skills",
          "qa-landing-mobile",
          "skill.yaml"
        ),
        "utf8"
      ),
      "",
      "ann"
    );
    const agentTest = GOOD.replace("tier: smoke", "tier: ai").concat(
      "\n      - agent: qa-store-only\n"
    );
    assert.deepEqual(
      checkTest("demo/x.test.yaml", agentTest, skills).problems,
      []
    );
    assert.match(
      checkTest("demo/x.test.yaml", agentTest, NO_STORED_SKILLS).problems[0]
        ?.message ?? "",
      /no skill qa-store-only/
    );
  });
});

describe("the test book", () => {
  it("a nested path is added, read back and refused when it has errors", async () => {
    const { book: tests } = book();
    const detail = await tests.add(
      "regression/quizzes/x.test.yaml",
      GOOD,
      "ann"
    );
    assert.equal(detail.path, "regression/quizzes/x.test.yaml");
    assert.equal(detail.version, 1);
    await assert.rejects(
      tests.add("demo/broken.test.yaml", "tests: [", "ann"),
      /problems/
    );
  });

  it("a stale basedOn is refused with 409", async () => {
    const { book: tests } = book();
    await tests.add("demo/x.test.yaml", GOOD, "ann");
    await assert.rejects(
      tests.replace(
        "demo/x.test.yaml",
        GOOD.replace("Pricing", "Prices"),
        "stale",
        "ann"
      ),
      /has changed since you opened it/
    );
  });

  it("a stored path that is also the branch's file is shadowed", async () => {
    const { book: tests } = book(["demo/x.test.yaml", "demo/other.test.yaml"]);
    await tests.add("demo/x.test.yaml", GOOD, "ann");
    const list = await tests.list("demo");
    assert.deepEqual(list.shadowed, ["demo/x.test.yaml"]);
    assert.deepEqual(list.repo, ["demo/other.test.yaml", "demo/x.test.yaml"]);
    assert.deepEqual(
      list.stored.map((entry) => entry.path),
      ["demo/x.test.yaml"]
    );
  });

  it("names the tests whose text has an agent step, the repo's and the store's", async () => {
    const { book: tests } = book({
      "demo/plain.test.yaml": GOOD,
      "demo/looks.test.yaml": `${GOOD}${AGENT_STEP}`,
      "demo/named.test.yaml": `${GOOD}\n      - agent: qa-landing-mobile\n`,
    });
    await tests.add(
      "regression/stored-looks.test.yaml",
      `${GOOD.replace("tier: smoke", "tier: ai")}${AGENT_STEP}`,
      "ann"
    );
    await tests.add("regression/stored-plain.test.yaml", GOOD, "ann");
    const list = await tests.list("demo");
    assert.deepEqual(list.agent, [
      "demo/looks.test.yaml",
      "demo/named.test.yaml",
      "regression/stored-looks.test.yaml",
    ]);
  });

  it("a stored test decides for its path: the repo's file of that path is not read", async () => {
    const { book: tests, reads } = book({
      "demo/x.test.yaml": `${GOOD}${AGENT_STEP}`,
    });
    await tests.add("demo/x.test.yaml", GOOD, "ann");
    const list = await tests.list("demo");
    assert.deepEqual(list.agent, []);
    assert.deepEqual(reads, []);
  });

  it("a commit's files are read once; the working tree's at every listing", async () => {
    const commit = book(
      { "demo/x.test.yaml": `${GOOD}${AGENT_STEP}` },
      "abc123"
    );
    await commit.book.list("demo");
    assert.deepEqual((await commit.book.list("demo")).agent, [
      "demo/x.test.yaml",
    ]);
    assert.deepEqual(commit.reads, ["demo/x.test.yaml"]);
    const tree = book({ "demo/x.test.yaml": GOOD });
    await tree.book.list("demo");
    await tree.book.list("demo");
    assert.deepEqual(tree.reads, ["demo/x.test.yaml", "demo/x.test.yaml"]);
  });
});

describe("who may do what", () => {
  it("a runner writes tests, an operator promotes and deletes, a viewer only reads", () => {
    assert.equal(hasRole("runner", TEST_EDITOR), true);
    assert.equal(hasRole("viewer", TEST_EDITOR), false);
    assert.equal(hasRole("runner", TEST_PROMOTER), false);
    assert.equal(hasRole("operator", TEST_PROMOTER), true);
  });
});

describe("scaffolds", () => {
  it("lists each scaffold by its tier with its text", async () => {
    const { listScaffolds } = await import("./scaffolds.ts");
    const scaffolds = listScaffolds();
    assert.deepEqual(
      scaffolds.map((scaffold) => scaffold.tier),
      ["ai", "regression", "smoke"]
    );
    assert.match(scaffolds[2]?.yaml ?? "", /tier: smoke/);
  });
});
