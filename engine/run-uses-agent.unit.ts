import assert from "node:assert/strict";
import { test } from "node:test";
import { runUsesAgentSteps } from "./ai/global-setup";
import { resolveAiSettings } from "./ai/settings";
import { buildEnvironment } from "./environment";
import { parseTestSuite } from "./loader";
import { resolveRun } from "./run-selection";
import { loadTemplates } from "./templates";
import type { ITestSuite } from "./types";
import { parseYamlText } from "./yaml-document";

const environment = buildEnvironment("staging");

function suite(tier: string, steps: string[]): ITestSuite {
  const text = [
    "suite: A suite",
    `tier: ${tier}`,
    "tests:",
    "  - name: a test",
    "    steps:",
    ...steps.map((step) => `      - ${step}`),
  ].join("\n");
  return parseTestSuite(
    `${tier}.test.yaml`,
    parseYamlText(text, `${tier}.test.yaml`),
    environment
  );
}

const SMOKE = suite("smoke", ["goto: /"]);
const WITH_AGENT = suite("ai", ["goto: /", "agent: qa-landing-mobile"]);
const TEMPLATES = loadTemplates();

test("a profile whose tiers hold no agent step: no", () => {
  assert.equal(
    runUsesAgentSteps(
      resolveRun("staging", "post-deploy"),
      resolveAiSettings("staging", "post-deploy"),
      [SMOKE],
      TEMPLATES
    ),
    false
  );
});

test("agent steps in a tier the profile does not run: no", () => {
  assert.equal(
    runUsesAgentSteps(
      resolveRun("staging", "smoke"),
      resolveAiSettings("staging", "smoke"),
      [SMOKE, WITH_AGENT],
      TEMPLATES
    ),
    false
  );
});

test("AI off on the environment (prod): no", () => {
  assert.equal(
    runUsesAgentSteps(
      resolveRun("prod", "post-deploy"),
      resolveAiSettings("prod", "post-deploy"),
      [WITH_AGENT],
      TEMPLATES
    ),
    false
  );
});

test("an agent step in a selected tier: yes", () => {
  assert.equal(
    runUsesAgentSteps(
      resolveRun("staging", "post-deploy"),
      resolveAiSettings("staging", "post-deploy"),
      [SMOKE, WITH_AGENT],
      TEMPLATES
    ),
    true
  );
});
