import type {
  IAgentLoopDeps,
  IAgentLoopResult,
  IAuthorTurn,
  IEvidence,
  IModelMessage,
  IModelPart,
} from "../../types";

// The loop an AI agent walks a site with (pnpm author, the explore step): the model sees the
// page, calls ONE tool, the caller runs it (guards first) and the model sees the page again —
// until a tool's answer ends the loop, the call limit is reached, the model errors, or it stops
// answering with tools. What a tool does and what ending means is the caller's.

const MAX_ANSWER_TOKENS = 2048;
const CALL_TIMEOUT_MS = 90_000;
// Older observations lose their screenshot and snapshot: a long walk would resend them all.
const OBSERVATIONS_KEPT = 2;

const NUDGE = "Use one of the tools; call finish when you are done.";
const ONE_AT_A_TIME =
  "not run: one tool at a time — look at the page after each step";

function observation(evidence: IEvidence, intro: string): IModelMessage {
  return {
    role: "user",
    parts: [
      { type: "image", png: evidence.png },
      {
        type: "text",
        text: [
          intro,
          `<page>\nURL: ${evidence.url}\n\nARIA snapshot:\n${evidence.aria}\n</page>`,
        ].join("\n\n"),
      },
    ],
  };
}

/** The observation without its screenshot and snapshot: what an older look leaves behind. */
function faded(message: IModelMessage): IModelMessage {
  if (
    message.role !== "user" ||
    !message.parts.some((part) => part.type === "image")
  ) {
    return message;
  }
  const parts: IModelPart[] = message.parts
    .filter((part) => part.type === "text")
    .map((part) =>
      part.type === "text"
        ? {
            type: "text",
            text: part.text.replace(
              /\n\nARIA snapshot:[\s\S]*<\/page>/,
              "\n(earlier look: screenshot and snapshot left out)\n</page>"
            ),
          }
        : part
    );
  return { role: "user", parts };
}

/** Keeps the screenshot of the last OBSERVATIONS_KEPT observations only. */
function fadeOld(messages: IModelMessage[]): IModelMessage[] {
  const withImages = messages
    .map((message, index) => ({ message, index }))
    .filter(
      ({ message }) =>
        message.role === "user" &&
        message.parts.some((part) => part.type === "image")
    )
    .map(({ index }) => index);
  const keep = new Set(withImages.slice(-OBSERVATIONS_KEPT));
  return messages.map((message, index) =>
    keep.has(index) ? message : faded(message)
  );
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function runAgentLoop<TEnd>(
  deps: IAgentLoopDeps<TEnd>
): Promise<IAgentLoopResult<TEnd>> {
  const look = async (intro: string): Promise<IModelMessage> => {
    const evidence = await deps.observe();
    deps.afterObserve?.(evidence);
    return observation(evidence, intro);
  };
  let messages: IModelMessage[] = [await look(deps.firstIntro)];
  const turns: IAuthorTurn[] = [];
  let calls = 0;
  let nudged = false;
  const end = (value: TEnd): IAgentLoopResult<TEnd> => ({ end: value, turns });

  for (;;) {
    let reply;
    try {
      reply = await deps.client.complete({
        system: deps.system,
        messages,
        tools: deps.tools,
        maxTokens: MAX_ANSWER_TOKENS,
        timeoutMs: CALL_TIMEOUT_MS,
      });
    } catch (error) {
      return end(deps.endWith(describeError(error)));
    }

    if (reply.toolCalls.length === 0) {
      calls += 1;
      if (nudged || calls >= deps.maxActions) {
        return end(deps.endWith("the model stopped using the tools"));
      }
      nudged = true;
      if (reply.text.trim() !== "") {
        messages.push({ role: "assistant", text: reply.text, toolCalls: [] });
      }
      messages.push({ role: "user", parts: [{ type: "text", text: NUDGE }] });
      continue;
    }
    nudged = false;
    messages.push({
      role: "assistant",
      text: reply.text,
      toolCalls: reply.toolCalls,
    });

    // One tool per reply: the model looks at the page between steps.
    const [first, ...others] = reply.toolCalls;
    const results: { callId: string; text: string }[] = others.map((other) => ({
      callId: other.id,
      text: ONE_AT_A_TIME,
    }));
    calls += 1;
    const answer = await deps.handle(first);
    results.unshift({ callId: first.id, text: answer.text });
    turns.push({
      tool: first.name,
      input: first.input,
      ok: answer.ok,
      result: answer.text,
    });
    if (answer.end !== null) {
      return end(answer.end);
    }

    if (calls >= deps.maxActions) {
      return end(
        deps.endWith(`reached ${deps.maxActions} tool calls without finishing`)
      );
    }
    messages.push({ role: "tool", results });
    messages.push(await look("The page now:"));
    messages = fadeOld(messages);
  }
}
