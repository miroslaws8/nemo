import type { ICrystalDraft, ICrystallizeOutcome, IVerifyRun } from "../types";

// A crystallized test is kept only if a plain run of it passes. A failing assertion is dropped and
// the test runs again, at most MAX_DROPS times; a failing step that is not an assertion (a goto, a
// click, a fill, the error check) keeps nothing. Never a red test; AI never turns one green: an
// ai_check not judged pass counts as failing, so it is dropped, not kept.

/** How many failing assertions a crystallization may drop. */
export const MAX_DROPS = 2;

/** Runs the draft until it passes, dropping a failing assertion at most MAX_DROPS times. */
export async function verifyDraft(
  draft: ICrystalDraft,
  run: (draft: ICrystalDraft, round: number) => Promise<IVerifyRun>
): Promise<ICrystallizeOutcome> {
  let current = draft;
  const dropped: string[] = [];
  for (let round = 1; ; round += 1) {
    const outcome = await run(current, round);
    if (outcome.passed) {
      return { verified: true, draft: current, dropped, runs: round };
    }
    const index = outcome.assertion;
    const failing = index === null ? undefined : current.assertions[index];
    if (failing === undefined) {
      return { verified: false, why: outcome.why, dropped, runs: round };
    }
    if (dropped.length >= MAX_DROPS) {
      return {
        verified: false,
        why: `it still failed after dropping ${dropped.length} assertion(s): ${outcome.why}`,
        dropped,
        runs: round,
      };
    }
    dropped.push(`${failing.about} (${outcome.why})`);
    current = {
      ...current,
      assertions: current.assertions.filter((_kept, kept) => kept !== index),
    };
  }
}
