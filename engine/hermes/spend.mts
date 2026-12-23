import type { ITokens } from "./stream.mts";
import { isRecord, numberOf } from "./text.mts";

// What a Hermes chat spent: its tokens, as the stream's result or the session's export counts
// them, and their price.

export interface IUsdPerMillion {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface IHermesUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedUsd: number;
}

/** The stream's result counts cache reads and writes inside its input tokens. */
export function tokensOfResult(value: unknown): ITokens | null {
  if (!isRecord(value)) {
    return null;
  }
  const cacheRead = numberOf(value.cache_read);
  const cacheWrite = numberOf(value.cache_write);
  return {
    uncached: Math.max(0, numberOf(value.input) - cacheRead - cacheWrite),
    output: numberOf(value.output),
    cacheRead,
    cacheWrite,
  };
}

/** A session's export counts them apart (and keeps them when the chat was stopped). */
export function tokensOfSession(value: unknown): ITokens | null {
  if (!isRecord(value) || typeof value.input_tokens !== "number") {
    return null;
  }
  return {
    uncached: numberOf(value.input_tokens),
    output: numberOf(value.output_tokens),
    cacheRead: numberOf(value.cache_read_tokens),
    cacheWrite: numberOf(value.cache_write_tokens),
  };
}

/** What a session's export says of its chat: its tokens and the model calls it made. */
export interface ISessionSpend {
  tokens: ITokens | null;
  modelCalls: number | null;
}

export const UNKNOWN_SESSION: ISessionSpend = {
  tokens: null,
  modelCalls: null,
};

export function spendOfSession(value: unknown): ISessionSpend {
  return {
    tokens: tokensOfSession(value),
    modelCalls:
      isRecord(value) && typeof value.api_call_count === "number"
        ? value.api_call_count
        : null,
  };
}

/** The tokens as the provider bills them: one with no cache writes bills them as new input. */
export function billed(tokens: ITokens, cacheWrites: boolean): ITokens {
  return cacheWrites
    ? tokens
    : {
        ...tokens,
        uncached: tokens.uncached + tokens.cacheWrite,
        cacheWrite: 0,
      };
}

/** Each kind of token is priced on its own; none counted: nothing known (null). */
export function usageOf(
  tokens: ITokens,
  prices: IUsdPerMillion
): IHermesUsage | null {
  const input = tokens.uncached + tokens.cacheRead + tokens.cacheWrite;
  if (input + tokens.output === 0) {
    return null;
  }
  const dollars =
    (tokens.uncached * prices.input +
      tokens.cacheRead * prices.cacheRead +
      tokens.cacheWrite * prices.cacheWrite +
      tokens.output * prices.output) /
    1_000_000;
  return {
    inputTokens: input,
    outputTokens: tokens.output,
    cacheReadTokens: tokens.cacheRead,
    cacheWriteTokens: tokens.cacheWrite,
    estimatedUsd: Math.round(dollars * 10_000) / 10_000,
  };
}
