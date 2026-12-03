import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { E2E_ROOT } from "../../../engine/paths.ts";
import { hasRole, TEST_EDITOR, TEST_PROMOTER } from "../../shared/access.ts";
import { ConsoleSkills, WorkingTreeSkills } from "../skills/skill-stores.ts";
import { checkTest } from "./test-check.ts";
import { repoFilesOf, TestBook } from "./test-book.ts";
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

// The branch's files: each path, and whether its listing tags it @agent-step (true).
function book(repoFiles: string[] | Record<string, boolean> = []): {
  book: TestBook;
} {
  const store = new ConsoleTests(
    fs.mkdtempSync(path.join(os.tmpdir(), "book-"))
  );
  const files: Record<string, boolean> = Array.isArray(repoFiles)
    ? Object.fromEntries(repoFiles.map((file) => [file, false]))
    : repoFiles;
  return {
    book: new TestBook(
      store,
      {
        files: async () => ({
          paths: Object.keys(files),
          agent: Object.keys(files).filter((file) => files[file]),
        }),
      },
      NO_STORED_SKILLS
    ),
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

  it("names the tests with an agent step: the repo's by the branch's listing, the store's by their text", async () => {
    const { book: tests } = book({
      "demo/plain.test.yaml": false,
      "demo/looks.test.yaml": true,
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
      "regression/stored-looks.test.yaml",
    ]);
  });

  it("a stored test decides for its path, whatever the branch's file of that path has", async () => {
    const { book: tests } = book({ "demo/x.test.yaml": true });
    await tests.add("demo/x.test.yaml", GOOD, "ann");
    const list = await tests.list("demo");
    assert.deepEqual(list.agent, []);
  });

  it("the branch's listing: tests under tests/, those tagged agent-step (with or without @), each once", () => {
    const files = repoFilesOf([
      { file: "tests/demo/a.test.yaml", tags: ["demo", "agent-step"] },
      { file: "tests/demo/a.test.yaml", tags: ["demo"] },
      { file: "tests/demo/b.test.yaml", tags: ["@agent-step"] },
      { file: "tests/demo/c.test.yaml", tags: [] },
      { file: "elsewhere/d.test.yaml", tags: ["agent-step"] },
      { file: null, tags: ["agent-step"] },
    ]);
    assert.deepEqual(files.paths, [
      "demo/a.test.yaml",
      "demo/b.test.yaml",
      "demo/c.test.yaml",
    ]);
    assert.deepEqual(files.agent, ["demo/a.test.yaml", "demo/b.test.yaml"]);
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
