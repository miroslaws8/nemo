import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { ConsoleTests } from "../tests/test-stores.ts";
import { saveAuthoredTest } from "./save-authored.ts";

const DRAFT =
  "suite: Pricing\ntier: smoke\ntests:\n  - name: opens\n    steps:\n      - goto: /pricing\n";

function store(): ConsoleTests {
  return new ConsoleTests(fs.mkdtempSync(path.join(os.tmpdir(), "authored-")));
}

describe("saving an AI-written test", () => {
  it("becomes a stored test v1 by the person, in the environment's folder", async () => {
    const tests = store();
    const saved = await saveAuthoredTest(
      tests,
      "demo",
      "pricing-opens.test.yaml",
      DRAFT,
      "ann"
    );
    assert.equal(saved, "demo/pricing-opens.test.yaml");
    const entry = tests.current("demo/pricing-opens.test.yaml");
    assert.equal(entry?.version, 1);
    assert.equal(entry?.versions[0]?.by, "ann");
  });

  it("an environment without a folder of its own saves under authored/", async () => {
    const tests = store();
    assert.equal(
      await saveAuthoredTest(tests, null, "x.test.yaml", DRAFT, null),
      "authored/x.test.yaml"
    );
  });

  it("a path the store has is refused with 409", async () => {
    const tests = store();
    await saveAuthoredTest(tests, "demo", "x.test.yaml", DRAFT, null);
    await assert.rejects(
      saveAuthoredTest(tests, "demo", "x.test.yaml", DRAFT, null),
      (error: unknown) =>
        error instanceof Error && "status" in error && error.status === 409
    );
  });
});
