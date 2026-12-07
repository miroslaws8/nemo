import type { TestInfo } from "@playwright/test";
import type { ICrystallizedNote, IGuardedRun, ISkillFile } from "../types";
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

/**
 * Why an agent of this safety is not crystallized (null: it is). Only a read_only agent runs
 * behind the write guard; a test made of another would replay its writes with no guard at all.
 */
export function crystallizeSafetyRefusal(
  safety: ISkillFile["safety"]
): string | null {
  return safety === "read_only"
    ? null
    : `only a read_only agent is crystallized (this one is ${safety}): a test of what it did would write`;
}

/**
 * Why what the guard saw keeps a test from being crystallized (null: nothing was sent): a write
 * of the app, or anything else that is not a read nor telemetry (another site's API, a beacon).
 * The guard blocked it here; a plain run of the test, with no guard, would send it.
 */
export function sendsRefusal(
  guarded: Pick<IGuardedRun<unknown>, "writes" | "elsewhere">
): string | null {
  const sent = [...new Set([...guarded.writes, ...guarded.elsewhere])];
  return sent.length === 0
    ? null
    : `it sends what a read-only test must not (blocked here, sent by a plain run): ${sent.join(
        ", "
      )}`;
}
