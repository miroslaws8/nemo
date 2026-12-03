import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { hasRole, TEST_EDITOR, TEST_PROMOTER } from "../../shared/access.ts";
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

function book(repoFiles: string[] = []): TestBook {
  const store = new ConsoleTests(
    fs.mkdtempSync(path.join(os.tmpdir(), "book-"))
  );
  return new TestBook(store, { files: async () => repoFiles });
}

describe("checking a test", () => {
  it("a YAML error is reported at its line", () => {
    const check = checkTest(
      "demo/x.test.yaml",
      "suite: X\ntier: smoke\ntests: [ unclosed\n"
    );
    assert.equal(check.problems[0]?.severity, "error");
    assert.equal(typeof check.problems[0]?.line, "number");
  });

  it("only: is refused: it would narrow every run to one test", () => {
    const check = checkTest(
      "demo/x.test.yaml",
      GOOD.replace("  - name: opens\n", "  - name: opens\n    only: true\n")
    );
    assert.match(check.problems[0]?.message ?? "", /only/);
  });

  it("agent in a smoke tier is refused with the tier's message", () => {
    const check = checkTest(
      "demo/x.test.yaml",
      `${GOOD}\n      - agent: qa-landing-mobile\n`
    );
    assert.match(
      check.problems[0]?.message ?? "",
      /tier "smoke" does not allow agent \(set tiers\.smoke\.agent: true\)/
    );
  });

  it("a good test has no problems", () => {
    assert.deepEqual(checkTest("demo/x.test.yaml", GOOD).problems, []);
  });
});

describe("the test book", () => {
  it("a nested path is added, read back and refused when it has errors", async () => {
    const tests = book();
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
    const tests = book();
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
    const tests = book(["demo/x.test.yaml", "demo/other.test.yaml"]);
    await tests.add("demo/x.test.yaml", GOOD, "ann");
    const list = await tests.list("demo");
    assert.deepEqual(list.shadowed, ["demo/x.test.yaml"]);
    assert.deepEqual(list.repo, ["demo/other.test.yaml", "demo/x.test.yaml"]);
    assert.deepEqual(
      list.stored.map((entry) => entry.path),
      ["demo/x.test.yaml"]
    );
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
