import { isRunnable } from "../hermes/step";
import { loadTestSuites } from "../loader";
import { selectRun } from "../run-selection";
import { loadTemplates } from "../templates";
import { resolveAiSettings } from "./settings";
import { agentStartProblem, aiStartProblem, stepsUse } from "./start-check";

/** Playwright's global setup: the AI start check (engine/ai/start-check.ts) for this run. */
export default async function globalSetup(): Promise<void> {
  const run = selectRun();
  const settings = resolveAiSettings(run.environment.name, run.profileName);
  if (settings === null) {
    return;
  }
  const templates = loadTemplates();
  const tierNames = run.tiers.map((tier) => tier.name);
  const cases = loadTestSuites(run.environment)
    .filter((suite) => tierNames.includes(suite.tier))
    .flatMap((suite) => suite.cases);
  const uses = (keyword: string): boolean =>
    cases.some((testCase) => stepsUse(testCase.steps, keyword, templates));
  const usedRoles = [...(uses("ai_check") ? [settings.judge.model] : [])];
  const isCi = Boolean(process.env.CI);
  const problem =
    aiStartProblem(settings, usedRoles, isCi) ??
    agentStartProblem(settings, uses("agent"), isCi, process.env, (command) =>
      isRunnable(command, process.env)
    );
  if (problem !== null) {
    throw new Error(problem);
  }
}
