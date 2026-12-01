import assert from "node:assert/strict";
import { test } from "node:test";
import { loadE2eConfig } from "../config";
import { missingAiKeys } from "./ai-keys";

test("missingAiKeys lists each distinct key variable once, with its roles", () => {
  const missing = missingAiKeys(loadE2eConfig(), "");
  const openai = missing.find((entry) => entry.variable === "QA_AI_OPENAI_KEY");
  assert.deepEqual(openai?.roles, ["fast", "tools"]);
  assert.equal(
    missing.filter((entry) => entry.variable === "QA_AI_OPENAI_KEY").length,
    1
  );
});

test("missingAiKeys skips a key that .env sets", () => {
  const missing = missingAiKeys(loadE2eConfig(), "QA_AI_OPENAI_KEY=sk-x\n");
  assert.ok(!missing.some((entry) => entry.variable === "QA_AI_OPENAI_KEY"));
  assert.ok(missing.some((entry) => entry.variable === "QA_AI_ANTHROPIC_KEY"));
});
