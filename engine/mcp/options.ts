import { z } from "zod";
import type { IMcpOptionsResult } from "../types";
import { DEFAULT_MAX_SPEND_USD } from "./spend";

// `nemo mcp [--max-spend 2.00]`: the command line, checked with zod.

export const MCP_USAGE =
  "Usage: nemo mcp [--max-spend 2.00]   (an MCP server on stdio: claude mcp add nemo -- npx -y nemo-qa mcp)";

/** The most --max-spend may be. */
export const MAX_MAX_SPEND_USD = 100;

const maxSpendSchema = z.coerce
  .number({ error: "--max-spend takes a number of dollars, e.g. 2.00" })
  .min(0, "--max-spend: 0 or more")
  .max(MAX_MAX_SPEND_USD, `--max-spend: at most ${MAX_MAX_SPEND_USD}`);

/** Reads `nemo mcp`'s arguments (after `mcp`). */
export function parseMcpOptions(argv: readonly string[]): IMcpOptionsResult {
  let maxSpend: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--max-spend") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--")) {
        return { ok: false, error: "--max-spend needs a value" };
      }
      maxSpend = value;
      index += 1;
    } else {
      return { ok: false, error: `unknown argument ${arg}` };
    }
  }
  const parsed = maxSpendSchema.safeParse(maxSpend ?? DEFAULT_MAX_SPEND_USD);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues.map((issue) => issue.message).join("; "),
    };
  }
  return { ok: true, options: { maxSpendUsd: parsed.data } };
}
