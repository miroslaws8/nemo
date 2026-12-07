import type { TestInfo } from "@playwright/test";
import type { ICrystallizedNote } from "../types";
import { CRYSTALLIZED_NOTE } from "./note";

// The `crystallized` annotation an agent step with `crystallize: true` leaves on its test. Apart
// from step.ts (which imports the runner): the agent step notes a refusal without loading it.

/** Adds the note to the test. */
export function note(
  testInfo: TestInfo,
  crystallized: ICrystallizedNote
): void {
  testInfo.annotations.push({
    type: CRYSTALLIZED_NOTE,
    description: JSON.stringify(crystallized),
  });
}

/** Notes that an agent step's crystallization kept nothing, and why. */
export function notCrystallized(
  testInfo: TestInfo,
  agentStep: number,
  why: string,
  extra: { dropped?: string[]; notes?: string[]; spendUsd?: number } = {}
): void {
  note(testInfo, {
    outcome: "not_crystallized",
    why,
    dropped: extra.dropped ?? [],
    notes: extra.notes ?? [],
    yaml: null,
    file: null,
    steps: 0,
    checks: 0,
    spendUsd: extra.spendUsd ?? 0,
    agentStep,
  });
}
