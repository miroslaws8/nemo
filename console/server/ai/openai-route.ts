import { z } from "zod";
import type { IAiSettings } from "../../../engine/types";
import type { SpendLedger } from "../agents/spend-ledger";
import { AGENT_MODELS } from "../settings";
import { budgetRefusal, type IProxiedRun } from "./proxy";

// The OpenAI-compatible side of the model proxy (docs/guide.md → Model proxy): Hermes Agent is
// configured with a custom OpenAI provider whose base URL is the console and whose key is the
// run's token. The call goes to api.openai.com with the console's key and only the console's key,
// whatever the body names; its usage is priced with AGENT_MODELS and counted against the run.

const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const PER_MILLION = 1_000_000;
// How much of the provider's error text goes back to branch code (redacted first, then cut).
const UPSTREAM_TEXT_LENGTH = 500;

export interface IOpenAiRouteDeps {
  apiKey(): string;
  settingsFor(env: string, profile: string): IAiSettings | null;
  ledger: SpendLedger;
  dailyUsd(): number;
  fetch: typeof fetch;
  // How long the provider may take to answer (OPENAI_ROUTE_TIMEOUT_MS).
  timeoutMs: number;
}

export interface IOpenAiAnswer {
  status: number;
  contentType: "application/json" | "text/event-stream";
  body: string;
}

type IOpenAiErrorType = "invalid_request_error" | "insufficient_quota";

const requestSchema = z
  .object({
    model: z.string(),
    stream: z.boolean().optional(),
    stream_options: z.unknown().optional(),
  })
  .passthrough();

const usageSchema = z.object({
  prompt_tokens: z.number().nonnegative(),
  completion_tokens: z.number().nonnegative(),
  prompt_tokens_details: z
    .object({ cached_tokens: z.number().nonnegative().optional() })
    .passthrough()
    .nullish(),
});

const toolCallSchema = z.record(z.string(), z.unknown());

const completionSchema = z
  .object({
    id: z.string().optional(),
    created: z.number().optional(),
    model: z.string().optional(),
    choices: z.array(
      z
        .object({
          index: z.number().optional(),
          message: z
            .object({ tool_calls: z.array(toolCallSchema).nullish() })
            .passthrough(),
          finish_reason: z.string().nullish(),
        })
        .passthrough()
    ),
    usage: usageSchema,
  })
  .passthrough();

type ICompletion = z.infer<typeof completionSchema>;

function json(status: number, value: unknown): IOpenAiAnswer {
  return {
    status,
    contentType: "application/json",
    body: JSON.stringify(value),
  };
}

function failure(
  status: number,
  type: IOpenAiErrorType,
  code: string,
  message: string
): IOpenAiAnswer {
  return json(status, { error: { message, type, code } });
}

// The whole answer as the one chunk of a stream (the upstream call was not streamed).
function asStream(completion: ICompletion): IOpenAiAnswer {
  const chunk = {
    id: completion.id,
    object: "chat.completion.chunk",
    created: completion.created,
    model: completion.model,
    choices: completion.choices.map((choice, position) => {
      const { tool_calls: toolCalls, ...message } = choice.message;
      return {
        index: choice.index ?? position,
        delta: {
          ...message,
          ...(toolCalls
            ? {
                tool_calls: toolCalls.map((call, callIndex) => ({
                  index: callIndex,
                  ...call,
                })),
              }
            : {}),
        },
        finish_reason: choice.finish_reason ?? null,
      };
    }),
    usage: completion.usage,
  };
  return {
    status: 200,
    contentType: "text/event-stream",
    body: `data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`,
  };
}

function parseJsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const DEFAULT_MAX_COMPLETION_TOKENS = 4096;

// What a 2xx answer without usable usage is charged: the request's size over four as prompt
// tokens, and the most it allowed as completion tokens.
function estimateUsd(
  price: { input: number; output: number },
  upstreamBody: string,
  request: Record<string, unknown>
): number {
  const limit = [request.max_completion_tokens, request.max_tokens].find(
    (value): value is number => typeof value === "number" && value >= 0
  );
  return (
    (Math.ceil(upstreamBody.length / 4) * price.input +
      (limit ?? DEFAULT_MAX_COMPLETION_TOKENS) * price.output) /
    PER_MILLION
  );
}

export class OpenAiRoute {
  constructor(private readonly deps: IOpenAiRouteDeps) {}

  async complete(run: IProxiedRun, body: unknown): Promise<IOpenAiAnswer> {
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) {
      return failure(
        400,
        "invalid_request_error",
        "invalid_request",
        "not a chat completion request (a model and messages are needed)"
      );
    }
    const {
      stream,
      stream_options: _streamOptions,
      ...forwarded
    } = parsed.data;
    const model = AGENT_MODELS.find(
      (candidate) =>
        candidate.provider === "openai" && candidate.id === forwarded.model
    );
    if (model === undefined) {
      return failure(
        400,
        "invalid_request_error",
        "model_not_found",
        `no model "${
          forwarded.model
        }" on this console (its models: ${this.openAiIds().join(", ")})`
      );
    }
    const settings = this.deps.settingsFor(run.env, run.profile);
    if (settings === null) {
      return failure(
        409,
        "invalid_request_error",
        "ai_off",
        `AI is off for ${run.env} on this console`
      );
    }
    const key = this.deps.apiKey();
    if (key === "") {
      return failure(
        503,
        "invalid_request_error",
        "no_key",
        "QA_CONSOLE_OPENAI_API_KEY is not set on this console"
      );
    }
    const refusal = budgetRefusal(
      run,
      settings.budgetUsdPerRun,
      this.deps.ledger,
      this.deps.dailyUsd()
    );
    if (refusal !== null) {
      return failure(
        refusal.status,
        "insufficient_quota",
        "budget",
        refusal.message
      );
    }
    const upstreamBody = JSON.stringify({ ...forwarded, stream: false });
    // Redacted before it is cut: a cut through the key would leave part of it.
    const redact = (text: string): string => {
      const redacted = text.split(key).join("***");
      return redacted.length > UPSTREAM_TEXT_LENGTH
        ? `${redacted.slice(0, UPSTREAM_TEXT_LENGTH)}…`
        : redacted;
    };
    let completion: ICompletion;
    try {
      const upstream = await this.deps.fetch(OPENAI_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${key}`,
        },
        body: upstreamBody,
        signal: AbortSignal.timeout(this.deps.timeoutMs),
      });
      const text = await upstream.text();
      if (!upstream.ok) {
        return failure(
          502,
          "invalid_request_error",
          "upstream_error",
          redact(`the model provider answered ${upstream.status}: ${text}`)
        );
      }
      const answer = completionSchema.safeParse(parseJsonOrNull(text));
      if (!answer.success) {
        // OpenAI billed this call: count a conservative estimate so it cannot escape the budget.
        this.deps.ledger.addTo(
          run.runId,
          estimateUsd(model.usdPerMillion, upstreamBody, forwarded)
        );
        return failure(
          502,
          "invalid_request_error",
          "upstream_error",
          "the model provider's answer has no usage to count"
        );
      }
      completion = answer.data;
    } catch (error) {
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      return failure(
        502,
        "invalid_request_error",
        "upstream_error",
        timedOut
          ? `the model provider did not answer within ${
              this.deps.timeoutMs / 1000
            } s`
          : redact(error instanceof Error ? error.message : String(error))
      );
    }
    const prompt = completion.usage.prompt_tokens;
    const cached = Math.min(
      completion.usage.prompt_tokens_details?.cached_tokens ?? 0,
      prompt
    );
    this.deps.ledger.addTo(
      run.runId,
      ((prompt - cached) * model.usdPerMillion.input +
        cached * model.usdPerMillion.cacheRead +
        completion.usage.completion_tokens * model.usdPerMillion.output) /
        PER_MILLION
    );
    return stream === true ? asStream(completion) : json(200, completion);
  }

  models(): { object: "list"; data: { id: string; object: "model" }[] } {
    return {
      object: "list",
      data: this.openAiIds().map((id) => ({ id, object: "model" as const })),
    };
  }

  private openAiIds(): string[] {
    return AGENT_MODELS.filter((model) => model.provider === "openai").map(
      (model) => model.id
    );
  }
}
