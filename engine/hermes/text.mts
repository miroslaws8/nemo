// Reading what Hermes prints (loose JSON) and shortening it for titles and errors. Plain node runs
// the files of engine/hermes (console/server/agents/agent-run.mts imports them): built-ins,
// sibling .mts files and `import type` only.

export type IRecord = Record<string, unknown>;

// How much of an error a step or a test keeps.
export const ERROR_LENGTH = 2000;

export function isRecord(value: unknown): value is IRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function numberOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** One line of at most `length` characters (… where it was cut). */
export function shorten(text: string, length: number): string {
  const single = text.replace(/\s+/g, " ").trim();
  return single.length <= length ? single : `${single.slice(0, length - 1)}…`;
}

export function firstLine(text: string): string {
  return text.split("\n").find((line) => line.trim() !== "") ?? "";
}
