import type { IAiSettings } from "../types";
import { missingKeys } from "./client";

export { stepsUse } from "../step-tree";

// In CI, a run whose tests ask the AI judge (ai_check) or explore while their model's key is not
// set stops before any test: every check would be "not judged", every walk "not explored", and a
// forgotten secret would look like passing tests.
// It runs as Playwright's global setup (engine/ai/global-setup.ts), so listing tests (`--list`,
// ci/validate.sh) and runs without an ai_check never trip it.

/** Why the run must not start, or null; `usedRoles`: the models the run's AI steps call. */
export function aiStartProblem(
  settings: IAiSettings | null,
  usedRoles: readonly string[],
  isCi: boolean
): string | null {
  if (settings === null || usedRoles.length === 0 || !isCi) {
    return null;
  }
  const missing = missingKeys(settings, usedRoles);
  return missing.length === 0
    ? null
    : `${missing.join("; ")} (CI: the run's tests use ai_check or explore)`;
}
