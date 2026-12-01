import { z } from "zod";

// What an ai_check step notes on its test (engine/steps/ai-check.ts): the question, the judge's
// decision and every look that led to it, and the name of the screenshot it attached. The QA
// console reads it back to show the decision on the step's row.

export const AI_CHECK_NOTE = "ai_check";

const verdictSchema = z.enum(["pass", "fail", "unsure"]);

export const aiCheckNoteSchema = z.object({
  question: z.string(),
  // "off": AI is off in this run; only the screenshot was attached, for a person to judge.
  outcome: z.enum(["pass", "fail", "unsure", "not_judged", "off"]),
  verdict: verdictSchema.nullable().default(null),
  confidence: z.number().nullable().default(null),
  reason: z.string().nullable().default(null),
  attempts: z
    .array(
      z.object({
        model: z.string(),
        lookedAt: z.string().nullable(),
        verdict: verdictSchema.nullable(),
        confidence: z.number().nullable(),
        error: z.string().nullable(),
      })
    )
    .default([]),
  // "ai-check-<n>": the n-th ai_check of the attempt; "<name>-marked" circles what failed.
  attachment: z.string(),
});
