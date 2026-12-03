import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { SpendLedger } from "../agents/spend-ledger.ts";
import { ModelProxy } from "./proxy.ts";
import { RunTokens } from "./run-tokens.ts";
import type { IAiSettings, IModelProtocol } from "../../../engine/types.ts";

const SETTINGS: IAiSettings = {
  models: {
    tools: {
      protocol: "openai",
      model: "console-model",
      baseUrl: "https://llm.console.example",
      keyVariable: "QA_AI_CONSOLE_KEY",
      vision: true,
      usdPerMillion: { input: 1_000_000, output: 0 },
      params: {},
    },
  },
  judge: {
    model: "tools",
    escalateTo: null,
    minConfidence: 0.7,
    retries: 0,
    blocking: true,
  },
  budgetUsdPerRun: 2,
  author: null,
  explore: null,
};

const REQUEST = {
  system: "s",
  messages: [],
  tools: [],
  maxTokens: 10,
  timeoutMs: 1000,
};

function setup(dailyUsd = 20): {
  proxy: ModelProxy;
  calls: { baseUrl: string | null; key: string | null }[];
  ledger: SpendLedger;
} {
  const calls: { baseUrl: string | null; key: string | null }[] = [];
  const protocol: IModelProtocol = {
    async complete(model, apiKey) {
      calls.push({ baseUrl: model.baseUrl, key: apiKey });
      return {
        text: "ok",
        toolCalls: [],
        usage: { inputTokens: 1, outputTokens: 0 },
        refused: false,
      };
    },
  };
  const ledger = new SpendLedger(
    fs.mkdtempSync(path.join(os.tmpdir(), "ledger-"))
  );
  const proxy = new ModelProxy({
    settingsFor: () => SETTINGS,
    keyOf: (variable) =>
      variable === "QA_AI_CONSOLE_KEY" ? "console-secret" : "",
    ledger,
    dailyUsd: () => dailyUsd,
    protocols: { openai: protocol, anthropic: protocol },
  });
  return { proxy, calls, ledger };
}

describe("the model proxy", () => {
  it("uses the console's own model, base_url and key", async () => {
    const { proxy, calls } = setup();
    await proxy.complete(
      { runId: "r1", env: "staging", profile: "post-deploy" },
      "tools",
      REQUEST
    );
    assert.deepEqual(calls, [
      { baseUrl: "https://llm.console.example", key: "console-secret" },
    ]);
  });

  it("refuses a role the console does not have", async () => {
    const { proxy } = setup();
    await assert.rejects(
      proxy.complete(
        { runId: "r1", env: "staging", profile: "p" },
        "sneaky",
        REQUEST
      ),
      /no model "sneaky" on this console/
    );
  });

  it("past the run's budget or the day's limit, the answer is budget", async () => {
    const { proxy } = setup();
    // Each call costs $1 (1 input token at $1,000,000 per million): the run's budget is $2.
    const run = { runId: "r2", env: "staging", profile: "p" };
    await proxy.complete(run, "tools", REQUEST);
    await proxy.complete(run, "tools", REQUEST);
    await assert.rejects(
      proxy.complete(run, "tools", REQUEST),
      (error: unknown) =>
        error instanceof Error && "reason" in error && error.reason === "budget"
    );
    const daily = setup(1);
    await daily.proxy.complete(
      { runId: "r3", env: "s", profile: "p" },
      "tools",
      REQUEST
    );
    await assert.rejects(
      daily.proxy.complete(
        { runId: "r4", env: "s", profile: "p" },
        "tools",
        REQUEST
      ),
      /today/
    );
  });

  it("the ledger sums agent checks and proxied runs for the day", async () => {
    const { proxy, ledger } = setup();
    ledger.add("agent-run", 0.5);
    await proxy.complete(
      { runId: "r5", env: "s", profile: "p" },
      "tools",
      REQUEST
    );
    assert.equal(ledger.spentOn(), 1.5);
    assert.equal(ledger.spentBy("r5"), 1);
  });
});

describe("run tokens", () => {
  it("a token names its run until it is revoked", () => {
    const tokens = new RunTokens();
    const token = tokens.issue("run-1");
    assert.equal(tokens.runOf(token), "run-1");
    assert.equal(tokens.runOf("guess"), null);
    tokens.revoke("run-1");
    assert.equal(tokens.runOf(token), null);
  });
});

describe("provider errors", () => {
  it("come back without the console's key", async () => {
    const protocol: IModelProtocol = {
      async complete() {
        throw new Error("401: invalid key console-secret for this project");
      },
    };
    const proxy = new ModelProxy({
      settingsFor: () => SETTINGS,
      keyOf: () => "console-secret",
      ledger: new SpendLedger(
        fs.mkdtempSync(path.join(os.tmpdir(), "ledger-"))
      ),
      dailyUsd: () => 20,
      protocols: { openai: protocol, anthropic: protocol },
    });
    await assert.rejects(
      proxy.complete({ runId: "r9", env: "s", profile: "p" }, "tools", REQUEST),
      (error: unknown) =>
        error instanceof Error &&
        !error.message.includes("console-secret") &&
        error.message.includes("***") &&
        "status" in error &&
        error.status === 502
    );
  });
});

describe("the spend ledger", () => {
  it("counts a run that spans midnight once per day", () => {
    const ledger = new SpendLedger(
      fs.mkdtempSync(path.join(os.tmpdir(), "ledger-"))
    );
    ledger.addTo("long", 1, new Date("2026-12-03T23:59:00Z"));
    ledger.addTo("long", 2, new Date("2026-12-04T00:01:00Z"));
    assert.equal(ledger.spentOn(new Date("2026-12-03T12:00:00Z")), 1);
    assert.equal(ledger.spentOn(new Date("2026-12-04T12:00:00Z")), 2);
    assert.equal(ledger.spentBy("long"), 3);
  });
});
