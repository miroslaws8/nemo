import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { AGENT_NOTE, agentNoteSchema } from "../hermes/agent-note";
import type {
  IAgentNote,
  IAgentStepResult,
  IAiRunContext,
  IAiSettings,
  IModelClient,
} from "../types";
import {
  agentStep,
  agentStepOff,
  attachAgentFiles,
  blockedWritesReview,
  strayReview,
} from "./agent";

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

  it("the tabs Hermes left: none says nothing, each is named, a reading that fails is said", async () => {
    assert.equal(await strayReview(async () => []), null);
    assert.equal(
      await strayReview(async () => ["https://demo.example.com/"]),
      "the agent opened a tab of its own (signed out): https://demo.example.com/"
    );
    assert.equal(
      await strayReview(async () => {
        throw new Error("CDP port 9333 does not answer");
      }),
      "could not check for tabs the agent opened: CDP port 9333 does not answer"
    );
  });

  it("a read-only skill's blocked writes are named once each", () => {
    assert.equal(blockedWritesReview("qa-landing-mobile", []), null);
    assert.equal(
      blockedWritesReview("qa-landing-mobile", [
        "POST /api/drafts",
        "POST /api/drafts",
        "DELETE /api/notes/1",
      ]),
      "agent qa-landing-mobile is read-only: the engine blocked what it tried to write: POST /api/drafts, DELETE /api/notes/1"
    );
  });

  it("an attachment that fails does not stop the others, and its error comes back", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-attach-"));
    try {
      const shot = path.join(dir, "01-home.png");
      fs.writeFileSync(shot, "png");
      const streamFile = path.join(dir, "stream.ndjson");
      fs.writeFileSync(streamFile, "{}\n");
      const result: IAgentStepResult = {
        ending: "passed",
        errors: [],
        report: "RESULT: PASS",
        checks: [],
        screenshots: [shot],
        usage: null,
        streamFile,
      };
      const attached: string[] = [];
      const files = await attachAgentFiles(
        async (name) => {
          if (name.endsWith("stream.ndjson")) {
            throw new Error("disk full");
          }
          attached.push(name);
        },
        1,
        result,
        "# skill"
      );
      assert.deepEqual(attached, ["agent-1-01-home.png", "agent-1-SKILL.md"]);
      assert.deepEqual(
        [...files.shots],
        [["01-home.png", "agent-1-01-home.png"]]
      );
      assert.deepEqual(files.errors, [
        "could not attach agent-1-stream.ndjson: disk full",
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
