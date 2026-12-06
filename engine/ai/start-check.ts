import { hermesExecutable } from "../hermes/step";
import type { IAiSettings } from "../types";
import { missingKeys } from "./client";

export { stepsUse } from "../step-tree";

// In CI, a run whose tests ask the AI judge (ai_check) while its model's key is not set stops
// before any test: every check would be "not judged", and a forgotten secret would look like
// passing tests.
// The same for a run whose tests use `agent`: without Hermes, or without the model's key (a run
// through the console's proxy has none of its own), each agent step would fail or not run.
// It runs as Playwright's global setup (engine/ai/global-setup.ts), so listing tests (`--list`,
// nemo ci validate) and runs without an ai_check or agent step never trip it.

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
    : `${missing.join("; ")} (CI: the run's tests use ai_check)`;
}

/**
 * Why a CI run whose tests use `agent` (with AI on and an ai.agent section) must not start, or
 * null: Hermes (QA_HERMES, else hermes on the PATH) is not runnable, or the agent's model has no
 * key while the run does not go through the console's proxy.
 */
export function agentStartProblem(
  settings: IAiSettings | null,
  usesAgent: boolean,
  isCi: boolean,
  env: NodeJS.ProcessEnv,
  runnable: (command: string) => boolean
): string | null {
  const agent = settings?.agent ?? null;
  if (settings === null || agent === null || !usesAgent || !isCi) {
    return null;
  }
  const hermes = hermesExecutable(env);
  const proxied =
    (env.QA_AI_PROXY_URL?.trim() ?? "") !== "" &&
    (env.QA_AI_PROXY_TOKEN?.trim() ?? "") !== "";
  const problems = [
    ...(runnable(hermes)
      ? []
      : [`no runnable Hermes Agent (${hermes}): install it or set QA_HERMES`]),
    ...(proxied ? [] : missingKeys(settings, [agent.model], env)),
  ];
  return problems.length === 0
    ? null
    : `${problems.join("; ")} (CI: the run's tests use agent)`;
}
