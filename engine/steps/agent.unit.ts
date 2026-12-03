import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AGENT_NOTE, agentNoteSchema } from "../hermes/agent-note";
import type {
  IAgentNote,
  IAiRunContext,
  IAiSettings,
  IModelClient,
} from "../types";
import { agentStep, agentStepOff } from "./agent";

const SETTINGS: IAiSettings = {
  models: {
    tools: {
      protocol: "openai",
      model: "gpt-test",
      baseUrl: null,
      keyVariable: "QA_AI_AGENT_UNIT_KEY",
      vision: true,
      usdPerMillion: { input: 1, output: 1 },
      params: {},
    },
  },
  judge: {
    model: "tools",
    escalateTo: null,
    minConfidence: 0.7,
    retries: 2,
    blocking: true,
  },
  budgetUsdPerRun: 1,
  author: null,
  agent: { model: "tools", maxTurns: 60, timeCapMs: 900_000 },
};

const CLIENT: IModelClient = {
  role: "tools",
  model: "gpt-test",
  complete: () => Promise.reject(new Error("no model in unit tests")),
};

function aiWith(settings: IAiSettings): IAiRunContext {
  return {
    settings,
    primary: CLIENT,
    escalation: null,
    spend: { total: () => 0, add: () => undefined },
  };
}

describe("the agent step", () => {
  it("agentStepOff: AI off, no ai.agent, budget spent", () => {
    assert.equal(
      agentStepOff(false, aiWith(SETTINGS), 0),
      "AI is off for this run"
    );
    assert.equal(agentStepOff(true, null, 0), "AI is off for this run");
    assert.equal(
      agentStepOff(true, aiWith({ ...SETTINGS, agent: null }), 0),
      "no ai.agent section in e2e.config.yaml"
    );
    assert.equal(
      agentStepOff(true, aiWith(SETTINGS), 1),
      "the run's AI budget is spent"
    );
    assert.equal(agentStepOff(true, aiWith(SETTINGS), 0.5), null);
  });

  it("the note round-trips", () => {
    const note: IAgentNote = {
      skill: "qa-landing-mobile",
      origin: "store",
      version: 3,
      outcome: "failed",
      reason: "RESULT: FAIL — the menu does not open",
      report: "Report\nRESULT: FAIL — the menu does not open",
      checks: [
        {
          question: "Is the menu open?",
          verdict: "fail",
          confidence: 0.8,
          reason: "it stays shut",
          image: "agent-1-02-menu.png",
        },
      ],
      screenshots: ["agent-1-02-menu.png"],
      model: "gpt-test",
      usage: {
        inputTokens: 1000,
        outputTokens: 200,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedUsd: 0.003,
      },
    };
    assert.equal(AGENT_NOTE, "agent");
    assert.deepEqual(
      agentNoteSchema.parse(JSON.parse(JSON.stringify(note))),
      note
    );
  });

  it("is described by its skill and arguments, never replayed, and writes nothing it tracks", () => {
    assert.equal(agentStep.keyword, "agent");
    assert.equal(
      agentStep.describe("qa-landing-mobile"),
      "agent: qa-landing-mobile"
    );
    assert.equal(
      agentStep.describe({
        skill: "qa-landing-mobile",
        arguments: "menu only",
      }),
      "agent: qa-landing-mobile menu only"
    );
    assert.equal(agentStep.observesOnly, false);
    assert.equal(agentStep.neverReplay, true);
    assert.equal(agentStep.createsData, false);
    assert.equal(agentStep.schema.safeParse("../etc").success, false);
  });
});
