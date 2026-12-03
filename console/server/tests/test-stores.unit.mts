import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { aiDailySetup, testStoreSetup } from "../config.ts";
import { ConsoleTests, checkStoredPath } from "./test-stores.ts";

function consoleTests(): ConsoleTests {
  return new ConsoleTests(
    fs.mkdtempSync(path.join(os.tmpdir(), "tests-store-"))
  );
}

describe("the test store", () => {
  it("refuses a path that is not a test under tests/", () => {
    for (const bad of [
      "../x.test.yaml",
      "x.yaml",
      "Upper/x.test.yaml",
      "/abs/x.test.yaml",
    ]) {
      assert.throws(() => checkStoredPath(bad), /not a test path/, bad);
    }
    assert.doesNotThrow(() =>
      checkStoredPath("regression/quizzes/x.test.yaml")
    );
  });

  it("resolves the newest version on latest, the promoted one on prod", async () => {
    const store = consoleTests();
    await store.add("demo/pricing.test.yaml", "suite: one\n", "ann");
    await store.promote("demo/pricing.test.yaml", 1, "op");
    const now = store.current("demo/pricing.test.yaml");
    assert.ok(now !== null);
    await store.replace(
      "demo/pricing.test.yaml",
      "suite: two\n",
      now.hash,
      "ann"
    );
    await store.add("demo/new.test.yaml", "suite: new\n", "ann");
    const latest = store.resolve("latest");
    assert.deepEqual(
      latest.map((test) => [test.path, test.version]),
      [
        ["demo/new.test.yaml", 1],
        ["demo/pricing.test.yaml", 2],
      ]
    );
    const prod = store.resolve("prod");
    assert.deepEqual(
      prod.map((test) => [test.path, test.version]),
      [["demo/pricing.test.yaml", 1]]
    );
    assert.match(prod[0].yaml, /suite: one/);
  });

  it("refuses adding a path it has", async () => {
    const store = consoleTests();
    await store.add("demo/a.test.yaml", "suite: a\n", null);
    await assert.rejects(
      store.add("demo/a.test.yaml", "suite: b\n", null),
      /already/
    );
  });
});

describe("its settings", () => {
  it("s3 needs the bucket settings", () => {
    assert.deepEqual(testStoreSetup("s3", null).problems, [
      "QA_CONSOLE_TESTS_STORE=s3 needs the QA_CONSOLE_SKILLS_* bucket settings",
    ]);
    assert.deepEqual(testStoreSetup("folder", null).problems, []);
  });

  it("the daily AI limit is $20, or the old agent setting when only it is set", () => {
    assert.deepEqual(aiDailySetup(undefined, undefined), {
      dailyUsd: 20,
      warning: null,
    });
    assert.deepEqual(aiDailySetup(35, 5), { dailyUsd: 35, warning: null });
    const old = aiDailySetup(undefined, 8);
    assert.equal(old.dailyUsd, 8);
    assert.match(old.warning ?? "", /QA_CONSOLE_AI_DAILY_USD/);
  });
});
