import { z } from "zod";
import { stepAiSchema } from "../reporters/live-events";

// What an `agent` step notes on its test (engine/steps/agent.ts): the skill it ran (repo or the
// console's store, and which version; or the one written in the test), how it ended and why, Hermes's report, the verdicts it
// recorded for the skill's checks, the screenshots it attached and what it spent. The QA console
// reads it back to show the step's row as it shows an agent check.

export const AGENT_NOTE = "agent";

const usageSchema = z.object({
  inputTokens: z.number(),
  outputTokens: z.number(),
  cacheReadTokens: z.number(),
  cacheWriteTokens: z.number(),
  estimatedUsd: z.number(),
});

export const agentNoteSchema = z.object({
  skill: z.string(),
  origin: z.enum(["repo", "store"]),
  // The agent's part written in the test (an inline step): origin then says repo.
  inline: z.boolean().optional(),
  version: z.number().int().nullable(),
  // "not_run": AI is off, there is no ai.agent, the budget is spent or the model cannot be used.
  outcome: z.enum(["passed", "failed", "timedout", "not_run"]),
  reason: z.string().nullable(),
  report: z.string().nullable(),
  // Each check's `image` is the name of its screenshot's attachment (agent-<n>-<file>).
  checks: z.array(stepAiSchema),
  // The names of the screenshots' attachments.
  screenshots: z.array(z.string()),
  model: z.string().nullable(),
  usage: usageSchema.nullable(),
});

export type { IAgentNote } from "../types";
