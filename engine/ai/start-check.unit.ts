import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { agentStartProblem, aiStartProblem, stepsUse } from "./start-check";
import type { IAiSettings, IStepNode, ITemplateDefinition } from "../types";

const KEY = "QA_AI_START_CHECK_KEY";

const SETTINGS: IAiSettings = {
  models: {
    fast: {
      protocol: "openai",
      model: "m-1",
      baseUrl: null,
      keyVariable: KEY,
      vision: true,
      usdPerMillion: { input: 1, output: 1 },
      params: {},
    },
  },
  judge: {
    model: "fast",
    escalateTo: null,
    minConfidence: 0.7,
    retries: 2,
    blocking: true,
  },
  budgetUsdPerRun: 1,
  author: null,
  agent: null,
};

const LOCATION = { file: "t.yaml", line: 1, label: "t.yaml:1" };

function action(keyword: string): IStepNode {
  return {
    kind: "action",
    keyword,
    args: "x",
    position: 0,
    location: LOCATION,
  };
}

describe("the AI start check", () => {
  test("stops a CI run whose tests ask the judge without its key", () => {
    delete process.env[KEY];
    assert.match(
      aiStartProblem(SETTINGS, ["fast"], true) ?? "",
      /ai\.models\.fast\.key: QA_AI_START_CHECK_KEY is not set/
    );
  });

  test("lets it go without an ai_check, outside CI, with AI off, or with the key", () => {
    delete process.env[KEY];
    assert.equal(aiStartProblem(SETTINGS, [], true), null);
    assert.equal(aiStartProblem(SETTINGS, ["fast"], false), null);
    assert.equal(aiStartProblem(null, ["fast"], true), null);
    process.env[KEY] = "secret";
    assert.equal(aiStartProblem(SETTINGS, ["fast"], true), null);
  });

  test("a missing escalation key does not stop the run", () => {
    process.env[KEY] = "secret";
    delete process.env.QA_AI_START_CHECK_STRONG_KEY;
    const withEscalation: IAiSettings = {
      ...SETTINGS,
      models: {
        ...SETTINGS.models,
        strong: {
          ...SETTINGS.models.fast,
          keyVariable: "QA_AI_START_CHECK_STRONG_KEY",
        },
      },
      judge: { ...SETTINGS.judge, escalateTo: "strong" },
    };
    assert.equal(aiStartProblem(withEscalation, ["fast"], true), null);
  });

  test("finds ai_check inside a repeat and a template", () => {
    const templates = new Map<string, ITemplateDefinition>();
    assert.equal(stepsUse([action("goto")], "ai_check", templates), false);
    const repeat: IStepNode = {
      kind: "repeat",
      until: { text: "Done" },
      max: 3,
      steps: [action("ai_check")],
      position: 0,
      location: LOCATION,
    };
    assert.equal(stepsUse([repeat], "ai_check", templates), true);
  });
});

describe("the agent step's start check", () => {
  const AGENT_KEY = "QA_AI_START_CHECK_AGENT_KEY";
  const WITH_AGENT: IAiSettings = {
    ...SETTINGS,
    models: {
      ...SETTINGS.models,
      tools: { ...SETTINGS.models.fast, keyVariable: AGENT_KEY },
    },
    agent: { model: "tools", maxTurns: 60, timeCapMs: 900_000 },
  };
  const runnable = (command: string): boolean =>
    command === "/opt/hermes/bin/hermes";

  test("CI stops a run using agent without hermes or the role's key; not under the proxy's key", () => {
    const withHermes = { QA_HERMES: "/opt/hermes/bin/hermes" };
    const withKey = { ...withHermes, [AGENT_KEY]: "sk-agent" };
    assert.match(
      agentStartProblem(WITH_AGENT, true, true, withKey, () => false) ?? "",
      /Hermes.*\(CI: the run's tests use agent\)$/
    );
    assert.match(
      agentStartProblem(WITH_AGENT, true, true, withHermes, runnable) ?? "",
      /ai\.models\.tools\.key: QA_AI_START_CHECK_AGENT_KEY is not set \(CI: the run's tests use agent\)$/
    );
    assert.equal(
      agentStartProblem(WITH_AGENT, true, true, withKey, runnable),
      null
    );
    // Through the console's proxy the run has no key of its own: the token stands for it.
    assert.equal(
      agentStartProblem(
        WITH_AGENT,
        true,
        true,
        {
          ...withHermes,
          QA_AI_PROXY_URL: "http://127.0.0.1:7357",
          QA_AI_PROXY_TOKEN: "tok",
        },
        runnable
      ),
      null
    );
  });

  test("lets it go outside CI, without agent steps, with AI off or without ai.agent", () => {
    const none = {};
    assert.equal(
      agentStartProblem(WITH_AGENT, true, false, none, () => false),
      null
    );
    assert.equal(
      agentStartProblem(WITH_AGENT, false, true, none, () => false),
      null
    );
    assert.equal(
      agentStartProblem(null, true, true, none, () => false),
      null
    );
    assert.equal(
      agentStartProblem(SETTINGS, true, true, none, () => false),
      null
    );
  });
});
