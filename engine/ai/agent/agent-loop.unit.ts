import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { runAgentLoop } from "./loop";
import type {
  IAgentLoopDeps,
  IEvidence,
  IModelClient,
  IModelReply,
  IModelRequest,
  IModelToolCall,
} from "../../types";

type IQueued = IModelToolCall[] | string | Error;

let callNumber = 0;

function call(name: string, input: unknown = {}): IModelToolCall {
  callNumber += 1;
  return { id: `call_${callNumber}`, name, input };
}

function stubClient(queue: IQueued[]): IModelClient & {
  requests: IModelRequest[];
} {
  const requests: IModelRequest[] = [];
  return {
    role: "fast",
    model: "m-1",
    requests,
    async complete(request): Promise<IModelReply> {
      requests.push(structuredClone(request));
      const next = queue.shift();
      if (next === undefined) {
        throw new Error("no more replies queued");
      }
      if (next instanceof Error) {
        throw next;
      }
      return {
        text: typeof next === "string" ? next : "",
        toolCalls: typeof next === "string" ? [] : next,
        usage: { inputTokens: 1, outputTokens: 1 },
        refused: false,
      };
    },
  };
}

function evidenceAt(url: string): IEvidence {
  return { png: Buffer.from([1]), aria: "- main", url, top: 0, focus: null };
}

/** A loop whose `done` tool ends it with "finished", and whose other tools answer "ok". */
function deps(
  client: IModelClient,
  overrides: Partial<IAgentLoopDeps<string>> = {}
): IAgentLoopDeps<string> {
  let looks = 0;
  return {
    client,
    system: "system",
    tools: [
      { name: "look", description: "look", schema: { type: "object" } },
      { name: "done", description: "done", schema: { type: "object" } },
    ],
    firstIntro: "Start here.",
    observe: async () => {
      looks += 1;
      return evidenceAt(`https://example.com/${looks}`);
    },
    handle: async (toolCall) =>
      toolCall.name === "done"
        ? { ok: true, text: "finished", end: "finished" }
        : { ok: true, text: "ok", end: null },
    maxActions: 10,
    endWith: (reason) => `ended: ${reason}`,
    ...overrides,
  };
}

describe("runAgentLoop", () => {
  test("ends with the handler's end value", async () => {
    const client = stubClient([[call("look")], [call("done")]]);
    const result = await runAgentLoop(deps(client));
    assert.equal(result.end, "finished");
    assert.deepEqual(
      result.turns.map((turn) => turn.tool),
      ["look", "done"]
    );
  });

  test("nudges once, then ends when the model still uses no tools", async () => {
    const client = stubClient(["I think it is fine", "really fine"]);
    const result = await runAgentLoop(deps(client));
    assert.equal(result.end, "ended: the model stopped using the tools");
    assert.equal(client.requests.length, 2);
  });

  test("answers the extra tool calls of one reply without running them", async () => {
    const handled: string[] = [];
    const client = stubClient([[call("look"), call("look")], [call("done")]]);
    await runAgentLoop(
      deps(client, {
        handle: async (toolCall) => {
          handled.push(toolCall.id);
          return toolCall.name === "done"
            ? { ok: true, text: "finished", end: "finished" }
            : { ok: true, text: "ok", end: null };
        },
      })
    );
    assert.equal(handled.length, 2);
    const toolMessage = client.requests[1].messages.find(
      (message) => message.role === "tool"
    );
    assert.ok(toolMessage !== undefined && toolMessage.role === "tool");
    assert.match(toolMessage.results[1].text, /one tool at a time/);
  });

  test("ends with endWith at maxActions", async () => {
    const client = stubClient([[call("look")], [call("look")], [call("look")]]);
    const result = await runAgentLoop(deps(client, { maxActions: 2 }));
    assert.equal(result.end, "ended: reached 2 tool calls without finishing");
  });

  test("a model error ends with endWith and its message", async () => {
    const client = stubClient([[call("look")], new Error("budget spent")]);
    const result = await runAgentLoop(deps(client));
    assert.equal(result.end, "ended: budget spent");
  });

  test("afterObserve sees every observation the model is shown", async () => {
    const seen: string[] = [];
    const client = stubClient([[call("look")], [call("done")]]);
    await runAgentLoop(
      deps(client, { afterObserve: (evidence) => seen.push(evidence.url) })
    );
    assert.deepEqual(seen, ["https://example.com/1", "https://example.com/2"]);
  });
});
