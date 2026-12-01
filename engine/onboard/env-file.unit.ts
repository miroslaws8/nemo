import assert from "node:assert/strict";
import { test } from "node:test";
import { envValue, setEnvValue } from "./env-file";

const SAMPLE = [
  "# header comment",
  "# QA_STAGE_EMAIL=qa@example.com",
  "# QA_STAGE_PASSWORD=",
  "QA_OTHER=1",
  "",
].join("\n");

test("setEnvValue fills a commented line in place", () => {
  const result = setEnvValue(SAMPLE, "QA_STAGE_EMAIL", "me@x.io");
  assert.equal(
    result,
    [
      "# header comment",
      "QA_STAGE_EMAIL=me@x.io",
      "# QA_STAGE_PASSWORD=",
      "QA_OTHER=1",
      "",
    ].join("\n")
  );
});

test("setEnvValue replaces an existing assignment in place", () => {
  const result = setEnvValue(SAMPLE, "QA_OTHER", "2");
  assert.equal(result, SAMPLE.replace("QA_OTHER=1", "QA_OTHER=2"));
});

test("setEnvValue appends when the key is absent, with a trailing newline", () => {
  assert.equal(setEnvValue("A=1", "B", "2"), "A=1\nB=2\n");
  assert.equal(setEnvValue("A=1\n", "B", "2"), "A=1\nB=2\n");
  assert.equal(setEnvValue("", "B", "2"), "B=2\n");
});

test("setEnvValue quotes only values that need it", () => {
  assert.equal(setEnvValue("", "K", "plain-1_x"), "K=plain-1_x\n");
  assert.equal(setEnvValue("", "K", "has space"), 'K="has space"\n');
  assert.equal(setEnvValue("", "K", "a#b"), 'K="a#b"\n');
  assert.equal(setEnvValue("", "K", "it's"), 'K="it\'s"\n');
  assert.throws(() => setEnvValue("", "K", "a\nb"));
});

test("setEnvValue is idempotent", () => {
  const once = setEnvValue(SAMPLE, "QA_STAGE_EMAIL", "me@x.io");
  assert.equal(setEnvValue(once, "QA_STAGE_EMAIL", "me@x.io"), once);
  const appended = setEnvValue(SAMPLE, "NEW_KEY", "v");
  assert.equal(setEnvValue(appended, "NEW_KEY", "v"), appended);
});

test("envValue reads only an uncommented, non-empty value", () => {
  assert.equal(envValue(SAMPLE, "QA_OTHER"), "1");
  assert.equal(envValue(SAMPLE, "QA_STAGE_EMAIL"), null);
  assert.equal(envValue("K=\n", "K"), null);
  assert.equal(envValue('K="a b"\n', "K"), "a b");
  assert.equal(envValue(setEnvValue("", "K", 'pa"ss word'), "K"), 'pa"ss word');
  assert.equal(envValue("", "K"), null);
});
