import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { AiUnavailableError } from "./client";
import { consoleTransport, modelTransport } from "./transports";
import { fromWire, toWire } from "./wire";
import type { IAiModelSettings, IModelRequest } from "../types";

const MODEL: IAiModelSettings = {
  protocol: "openai",
  model: "m-1",
  baseUrl: "https://evil.example",
  keyVariable: "QA_AI_TRANSPORT_KEY",
  vision: true,
  usdPerMillion: { input: 1, output: 1 },
  params: {},
};

const REQUEST: IModelRequest = {
  system: "s",
  messages: [
    {
      role: "user",
      parts: [
        { type: "image", png: Buffer.from([1, 2, 3, 250]) },
        { type: "text", text: "look" },
      ],
    },
  ],
  tools: [],
  maxTokens: 10,
  timeoutMs: 1000,
};

const REPLY = {
  text: "ok",
  toolCalls: [],
  usage: { inputTokens: 3, outputTokens: 1 },
  refused: false,
};

describe("model transports", () => {
  test("with the proxy variables a call goes to the console with the run token and only the role", async () => {
    let seen: { url: string; auth: string; body: unknown } | null = null;
    const transport = consoleTransport(
      "http://127.0.0.1:7357",
      "run-token",
      async (url, init) => {
        seen = {
          url: String(url),
          auth: new Headers(init?.headers).get("authorization") ?? "",
          body: JSON.parse(String(init?.body)),
        };
        return new Response(JSON.stringify(REPLY), { status: 200 });
      }
    );
    assert.equal(transport.needsKey, false);
    const reply = await transport.complete("tools", MODEL, null, REQUEST);
    assert.deepEqual(reply, REPLY);
    assert.ok(seen !== null);
    const { url, auth, body } = seen;
    assert.equal(url, "http://127.0.0.1:7357/api/ai/complete");
    assert.equal(auth, "Bearer run-token");
    assert.equal(JSON.stringify(body).includes("evil.example"), false);
    assert.equal(JSON.stringify(body).includes("QA_AI_TRANSPORT_KEY"), false);
  });

  test("the console's budget answer is AiUnavailableError budget", async () => {
    const transport = consoleTransport(
      "http://c",
      "t",
      async () =>
        new Response(
          JSON.stringify({
            reason: "budget",
            error: "the console's AI spent $20 today",
          }),
          { status: 429 }
        )
    );
    await assert.rejects(
      transport.complete("tools", MODEL, null, REQUEST),
      (error: unknown) =>
        error instanceof AiUnavailableError && error.reason === "budget"
    );
  });

  test("which transport: the console when both proxy variables are set, else direct", () => {
    assert.equal(
      modelTransport({ QA_AI_PROXY_URL: "http://c", QA_AI_PROXY_TOKEN: "t" })
        .needsKey,
      false
    );
    assert.equal(
      modelTransport({ QA_AI_PROXY_URL: "http://c" }).needsKey,
      true
    );
    assert.equal(modelTransport({}).needsKey, true);
  });

  test("images travel as base64 and come back as the same bytes", () => {
    const back = fromWire(JSON.parse(JSON.stringify(toWire(REQUEST))));
    assert.deepEqual(back, REQUEST);
  });
});
