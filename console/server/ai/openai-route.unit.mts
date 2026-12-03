import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { SpendLedger } from "../agents/spend-ledger.ts";
import { OpenAiRoute } from "./openai-route.ts";
import type { IAiSettings } from "../../../engine/types.ts";

const SETTINGS: IAiSettings = {
  models: {},
  judge: {
    model: "tools",
    escalateTo: null,
    minConfidence: 0.7,
    retries: 0,
    blocking: true,
  },
  budgetUsdPerRun: 1,
  author: null,
  agent: null,
};

const RUN = { runId: "r1", env: "staging", profile: "p" };

interface ICall {
  url: string;
  authorization: string | null;
  body: Record<string, unknown>;
}

function setup(
  options: {
    key?: string;
    settings?: IAiSettings | null;
    dailyUsd?: number;
    reply?: () => Response;
    // In place of the fake that answers at once.
    fetch?: typeof fetch;
    timeoutMs?: number;
  } = {}
): { route: OpenAiRoute; calls: ICall[]; ledger: SpendLedger } {
  const calls: ICall[] = [];
  const ledger = new SpendLedger(
    fs.mkdtempSync(path.join(os.tmpdir(), "openai-route-"))
  );
  const fakeFetch: typeof fetch = async (input, init) => {
    const headers = new Headers(init?.headers);
    calls.push({
      url: String(input),
      authorization: headers.get("authorization"),
      body: JSON.parse(String(init?.body)),
    });
    return (
      options.reply?.() ??
      Response.json({
        id: "chatcmpl-1",
        object: "chat.completion",
        created: 1,
        model: "gpt-6-luna",
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: "hi",
              tool_calls: [
                {
                  id: "call_1",
                  type: "function",
                  function: { name: "look", arguments: "{}" },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
        usage: {
          prompt_tokens: 1_000_000,
          completion_tokens: 200_000,
          prompt_tokens_details: { cached_tokens: 400_000 },
        },
      })
    );
  };
  const route = new OpenAiRoute({
    apiKey: () => options.key ?? "console-key",
    settingsFor: () =>
      options.settings === undefined ? SETTINGS : options.settings,
    ledger,
    dailyUsd: () => options.dailyUsd ?? 20,
    fetch: options.fetch ?? fakeFetch,
    timeoutMs: options.timeoutMs ?? 60_000,
  });
  return { route, calls, ledger };
}

const MESSAGES = [{ role: "user", content: "hello" }];

describe("the OpenAI route of the model proxy", () => {
  it("a model not in AGENT_MODELS, or an Anthropic one, is refused with 400 naming gpt-6-luna", async () => {
    const { route, calls } = setup();
    for (const model of ["gpt-9", "claude-haiku-5-5"]) {
      const answer = await route.complete(RUN, { model, messages: MESSAGES });
      assert.equal(answer.status, 400);
      const parsed = JSON.parse(answer.body);
      assert.equal(parsed.error.type, "invalid_request_error");
      assert.match(parsed.error.message, /gpt-6-luna/);
    }
    assert.equal(calls.length, 0);
  });

  it("the call goes to api.openai.com with the console's key, whatever the body names", async () => {
    const { route, calls } = setup();
    await route.complete(RUN, {
      model: "gpt-6-luna",
      messages: MESSAGES,
      base_url: "https://evil.example",
      api_key: "sk-branch",
      stream: false,
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, "https://api.openai.com/v1/chat/completions");
    assert.equal(calls[0]?.authorization, "Bearer console-key");
  });

  it("usage is priced with AGENT_MODELS: 1M prompt (400k cached) + 200k completion on gpt-6-luna adds 0.164 to the run", async () => {
    const { route, ledger } = setup();
    const answer = await route.complete(RUN, {
      model: "gpt-6-luna",
      messages: MESSAGES,
    });
    assert.equal(answer.status, 200);
    assert.equal(answer.contentType, "application/json");
    assert.ok(Math.abs(ledger.spentBy("r1") - 0.164) < 1e-9);
  });

  it("past the run's budget, or the day's limit, is 429 insufficient_quota", async () => {
    const spent = setup();
    spent.ledger.addTo("r1", 1);
    const budget = await spent.route.complete(RUN, {
      model: "gpt-6-luna",
      messages: MESSAGES,
    });
    assert.equal(budget.status, 429);
    assert.equal(JSON.parse(budget.body).error.type, "insufficient_quota");
    const daily = setup({ dailyUsd: 0.1 });
    daily.ledger.addTo("other", 0.1);
    const day = await daily.route.complete(RUN, {
      model: "gpt-6-luna",
      messages: MESSAGES,
    });
    assert.equal(day.status, 429);
    assert.equal(JSON.parse(day.body).error.type, "insufficient_quota");
    assert.equal(spent.calls.length + daily.calls.length, 0);
  });

  it("stream: true is answered as one chunk and [DONE] from a call sent with stream false", async () => {
    const { route, calls } = setup();
    const answer = await route.complete(RUN, {
      model: "gpt-6-luna",
      messages: MESSAGES,
      stream: true,
      stream_options: { include_usage: true },
    });
    assert.equal(calls[0]?.body.stream, false);
    assert.equal("stream_options" in (calls[0]?.body ?? {}), false);
    assert.equal(answer.contentType, "text/event-stream");
    const lines = answer.body.split("\n\n").filter((line) => line !== "");
    assert.equal(lines.at(-1), "data: [DONE]");
    assert.equal(lines.length, 2);
    const chunk = JSON.parse((lines[0] ?? "").slice("data: ".length));
    assert.equal(chunk.object, "chat.completion.chunk");
    assert.equal(chunk.choices[0].delta.content, "hi");
    assert.equal(chunk.choices[0].delta.tool_calls[0].index, 0);
    assert.equal(chunk.choices[0].delta.tool_calls[0].function.name, "look");
    assert.equal(chunk.choices[0].finish_reason, "tool_calls");
    assert.equal(chunk.usage.prompt_tokens, 1_000_000);
  });

  it("an upstream error never carries the key", async () => {
    const { route } = setup({
      reply: () =>
        new Response(
          JSON.stringify({ error: { message: "bad key console-key here" } }),
          { status: 401 }
        ),
    });
    const answer = await route.complete(RUN, {
      model: "gpt-6-luna",
      messages: MESSAGES,
    });
    assert.equal(answer.status, 502);
    assert.ok(!answer.body.includes("console-key"));
    assert.match(answer.body, /\*\*\*/);
  });

  it("an upstream error's text is cut short, redacted before it is cut", async () => {
    const { route } = setup({
      reply: () =>
        new Response(`${"a".repeat(460)}console-key${"b".repeat(5000)}`, {
          status: 400,
        }),
    });
    const answer = await route.complete(RUN, {
      model: "gpt-6-luna",
      messages: MESSAGES,
    });
    assert.equal(answer.status, 502);
    const message: unknown = JSON.parse(answer.body).error.message;
    assert.ok(typeof message === "string");
    assert.ok(message.length < 600, `${message.length} characters`);
    assert.ok(!message.includes("console"));
    assert.match(message, /\*\*\*/);
  });

  it("an upstream call that does not answer in time is 502, and not charged", async () => {
    const { route, ledger } = setup({
      timeoutMs: 50,
      fetch: (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(init.signal?.reason)
          );
        }),
    });
    const answer = await route.complete(RUN, {
      model: "gpt-6-luna",
      messages: MESSAGES,
    });
    assert.equal(answer.status, 502);
    assert.match(answer.body, /did not answer within/);
    assert.equal(ledger.spentBy("r1"), 0);
  });

  it("a 2xx answer without usage is 502 and charges an estimate of the request", async () => {
    const { route, calls, ledger } = setup({
      reply: () => Response.json({ id: "x", choices: [] }),
    });
    const answer = await route.complete(RUN, {
      model: "gpt-6-luna",
      messages: MESSAGES,
      max_tokens: 1000,
    });
    assert.equal(answer.status, 502);
    const sent = JSON.stringify(calls[0]?.body);
    const expected =
      (Math.ceil(sent.length / 4) * 0.1 + 1000 * 0.5) / 1_000_000;
    assert.ok(expected > 0);
    assert.ok(Math.abs(ledger.spentBy("r1") - expected) < 1e-12);
    const unparsable = setup({ reply: () => new Response("not json") });
    await unparsable.route.complete(RUN, {
      model: "gpt-6-luna",
      messages: MESSAGES,
    });
    assert.ok(unparsable.ledger.spentBy("r1") > 0);
  });

  it("an upstream non-2xx is not charged", async () => {
    const { route, ledger } = setup({
      reply: () => new Response("{}", { status: 500 }),
    });
    await route.complete(RUN, { model: "gpt-6-luna", messages: MESSAGES });
    assert.equal(ledger.spentBy("r1"), 0);
  });

  it("no QA_CONSOLE_OPENAI_API_KEY is 503, AI off on the environment 409", async () => {
    const noKey = setup({ key: "" });
    const answer = await noKey.route.complete(RUN, {
      model: "gpt-6-luna",
      messages: MESSAGES,
    });
    assert.equal(answer.status, 503);
    const off = setup({ settings: null });
    const refused = await off.route.complete(RUN, {
      model: "gpt-6-luna",
      messages: MESSAGES,
    });
    assert.equal(refused.status, 409);
    assert.equal(noKey.calls.length + off.calls.length, 0);
  });

  it("lists the OpenAI models", () => {
    const { route } = setup();
    assert.deepEqual(route.models(), {
      object: "list",
      data: [{ id: "gpt-6-luna", object: "model" }],
    });
  });
});
