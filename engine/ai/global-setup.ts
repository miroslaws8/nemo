import { isRunnable } from "../hermes/step";
import { loadTestSuites } from "../loader";
import { selectRun } from "../run-selection";
import { loadTemplates } from "../templates";
import type {
  IAiSettings,
  IRunSelection,
  ITemplateDefinition,
  ITestSuite,
} from "../types";
import { resolveAiSettings } from "./settings";
import { agentStartProblem, aiStartProblem, stepsUse } from "./start-check";

/**
 * Whether the run needs Hermes: AI is on with an ai.agent section and a test of the run's tiers
 * uses `agent` (inside a template or a repeat too). CI installs Hermes only when this is true.
 */
export function runUsesAgentSteps(
  run: IRunSelection,
  settings: IAiSettings | null,
  suites: ITestSuite[],
  templates: ReadonlyMap<string, ITemplateDefinition>
): boolean {
  if (settings === null || settings.agent === null) {
    return false;
  }
  const tierNames = run.tiers.map((tier) => tier.name);
  return suites
    .filter((suite) => tierNames.includes(suite.tier))
    .some((suite) =>
      suite.cases.some((testCase) =>
        stepsUse(testCase.steps, "agent", templates)
      )
    );
}

/** Playwright's global setup: the AI start check (engine/ai/start-check.ts) for this run. */
export default async function globalSetup(): Promise<void> {
  const run = selectRun();
  const settings = resolveAiSettings(run.environment.name, run.profileName);
  if (settings === null) {
    return;
  }
  const templates = loadTemplates();
  const tierNames = run.tiers.map((tier) => tier.name);
  const suites = loadTestSuites(run.environment);
  const cases = suites
    .filter((suite) => tierNames.includes(suite.tier))
    .flatMap((suite) => suite.cases);
  const usesAiCheck = cases.some((testCase) =>
    stepsUse(testCase.steps, "ai_check", templates)
  );
  const usedRoles = [...(usesAiCheck ? [settings.judge.model] : [])];
  const isCi = Boolean(process.env.CI);
  const problem =
    aiStartProblem(settings, usedRoles, isCi) ??
    agentStartProblem(
      settings,
      runUsesAgentSteps(run, settings, suites, templates),
      isCi,
      process.env,
      (command) => isRunnable(command, process.env)
    );
  if (problem !== null) {
    throw new Error(problem);
  }
}
