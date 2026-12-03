import { z } from "zod";
import { FINDING_CATEGORIES } from "../settings-schema";

// What an explore step notes on its test (engine/steps/explore.ts): what it looked at, how it
// went, and every finding with its outcome and the name of its marked screenshot. The QA console
// reads it back to show the findings on the step's row (console/shared/explore.ts).

export const EXPLORE_NOTE = "explore";

export const exploreNoteSchema = z.object({
  focus: z.string(),
  // off: exploring is off here; not_explored: on, but the walk could not start.
  outcome: z.enum(["explored", "off", "not_explored"]),
  // Why it is off or did not explore; null when it explored.
  reason: z.string().nullable(),
  covered: z.string().nullable(),
  actions: z.number().int().min(0),
  // Findings the step's accept list left out.
  accepted: z.number().int().min(0),
  stoppedBecause: z.string().nullable(),
  findings: z.array(
    z.object({
      category: z.enum(FINDING_CATEGORIES),
      outcome: z.enum(["critical", "warning", "review"]),
      confidence: z.number(),
      title: z.string(),
      details: z.string(),
      url: z.string(),
      secondLook: z.string().nullable(),
      // "explore-<n>-<k>": the k-th finding of the n-th explore step of the attempt.
      attachment: z.string(),
    })
  ),
});
