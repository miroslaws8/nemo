import { z } from "zod";
import type { ICrystallizedNote } from "../types";

// What an `agent` step with `crystallize: true` left on its test (one annotation per such step):
// the test it made of what the agent did, verified by a plain run, or why there is none. nemo
// agent, nemo mcp and the console read it from the test's annotations. This file imports only zod:
// the console's web app bundles it.

/** The header's line on an agent step's proposal (a test of its own drops it). */
export const PROPOSAL_COMMENT =
  "# A proposal: its test is unchanged. Read it, then save it as a .test.yaml to keep it.";

/** A crystallized proposal's text as a test of its own: without the proposal's line. */
export function asTestFile(yaml: string): string {
  return yaml
    .split("\n")
    .filter((line) => line !== PROPOSAL_COMMENT)
    .join("\n");
}

/** The annotation's type. */
export const CRYSTALLIZED_NOTE = "crystallized";

export const crystallizedNoteSchema = z.object({
  // verified: a plain run of the test passed; not_crystallized: nothing was kept (why says why).
  outcome: z.enum(["verified", "not_crystallized"]),
  why: z.string(),
  // The assertions dropped because they failed the verification, each in words.
  dropped: z.array(z.string()),
  // What else the crystallization left out or noticed (a secret typed, a page off the site…).
  notes: z.array(z.string()),
  // The test's YAML (null: not crystallized), and the proposal file it was written to.
  yaml: z.string().nullable(),
  file: z.string().nullable(),
  // How many steps it replays (the agent's), and how many checks (assertions) it ends with.
  steps: z.number().int().min(0),
  checks: z.number().int().min(0),
  // How many steps the test has in all: its steps before the agent's, the agent's, the checks
  // (absent from an older note).
  testSteps: z.number().int().min(0).optional(),
  // What its verification runs spent on the AI judge (their ai_check steps), in US dollars.
  spendUsd: z.number().min(0),
  // The agent step it came from: the n-th agent step of the test (agent-<n>-… attachments).
  agentStep: z.number().int().min(1),
});

/** A crystallized annotation's description read back; null when it is not one. */
export function readCrystallizedNote(
  description: string | undefined
): ICrystallizedNote | null {
  try {
    const parsed = crystallizedNoteSchema.safeParse(
      JSON.parse(description ?? "")
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function counted(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** What a crystallized test holds, in words: "the test has 3 steps (1 from the agent), 1 check". */
export function crystallizedCounts(
  note: Pick<ICrystallizedNote, "steps" | "checks" | "testSteps">
): string {
  const checks = counted(note.checks, "check");
  if (note.testSteps === undefined) {
    return `${counted(note.steps, "step")} from the agent, ${checks}`;
  }
  return `the test has ${counted(note.testSteps, "step")} (${
    note.steps === 0 ? "none" : note.steps
  } from the agent), ${checks}`;
}
