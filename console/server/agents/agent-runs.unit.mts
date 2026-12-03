import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { IAiSettings } from "../../../engine/types/index.ts";
import { OpenAiRoute } from "../ai/openai-route.ts";
import { WorkingTreeSkills } from "../skills/skill-stores.ts";
import type { IRunners } from "../types.ts";
import { WorkingTree } from "../workspaces/strategies.ts";
import { AgentRuns } from "./agent-runs.ts";
import { SpendLedger } from "./spend-ledger.ts";

// QA_CONSOLE_AI_DAILY_USD is one limit for the console's whole AI: the agent checks (and AI work
// such as writing a skill) and the runs' model calls through the proxy count in one ledger.

const SETTINGS: IAiSettings = {
  models: {},
  judge: {
    model: "tools",
    escalateTo: null,
    minConfidence: 0.7,
    retries: 0,
    blocking: true,
  },
  budgetUsdPerRun: 10,
  author: null,
  agent: null,
};

const NO_RUNNERS: IRunners = {
  setUp: () => [],
  node: () => {
    throw new Error("no runner in this test");
  },
  command: () => {
    throw new Error("no runner in this test");
  },
  variables: () => ({}),
  authDir: () => null,
  share: () => undefined,
  kill: () => undefined,
};

// An answer of gpt-6-luna: 1M prompt tokens (400k cached) and 200k completion cost 0.164.
const answer = (): Response =>
  Response.json({
    id: "chatcmpl-1",
    created: 1,
    model: "gpt-6-luna",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: "hi" },
        finish_reason: "stop",
      },
    ],
    usage: {
      prompt_tokens: 1_000_000,
      completion_tokens: 200_000,
      prompt_tokens_details: { cached_tokens: 400_000 },
    },
  });

describe("one spend ledger for the console's AI", () => {
  it("what a run spends through the proxy counts in the agent checks' day, and theirs stops the proxy", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-runs-"));
    try {
      const ledger = new SpendLedger(path.join(dir, "state"));
      const agents = new AgentRuns(
        {
          dataDir: dir,
          agents: {
            hermes: "hermes",
            apiKeys: { anthropic: null, openai: "console-key" },
            dailyUsd: 1,
          },
        },
        NO_RUNNERS,
        new WorkingTree(),
        new WorkingTreeSkills(),
        ledger
      );
      const route = new OpenAiRoute({
        apiKey: () => "console-key",
        settingsFor: () => SETTINGS,
        ledger,
        dailyUsd: () => 1,
        fetch: async () => answer(),
        timeoutMs: 60_000,
      });
      const run = { runId: "r1", env: "staging", profile: "p" };
      const request = { model: "gpt-6-luna", messages: [] };

      assert.equal((await route.complete(run, request)).status, 200);
      assert.equal(agents.spend().todayUsd, 0.164);

      // A skill written with AI the same day: the proxy's next call is past the day's limit.
      agents.recordSpend("skill-writer-1", 0.9);
      const refused = await route.complete(run, request);
      assert.equal(refused.status, 429);
      assert.match(refused.body, /QA_CONSOLE_AI_DAILY_USD/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
