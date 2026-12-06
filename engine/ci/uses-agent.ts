import { runUsesAgentSteps } from "../ai/global-setup";
import { resolveAiSettings } from "../ai/settings";
import { loadTestSuites } from "../loader";
import { selectRun } from "../run-selection";
import { runWhenMain } from "../scripts/cli-options";
import { loadTemplates } from "../templates";

// Whether this run's tests use `agent` steps (`nemo ci run` installs Hermes only then). E2E_ENV,
// E2E_PROFILE and E2E_STORED_TESTS pick the selection as they do for Playwright. Prints
// `agent steps: yes|no (<why>)`; `nemo ci uses-agent` exits 0 for yes, 1 for no.

/** Whether the selected run's tests use `agent`, with the line saying why. */
export function runUsesAgent(): { usesAgent: boolean; line: string } {
  const run = selectRun();
  const settings = resolveAiSettings(run.environment.name, run.profileName);
  const usesAgent = runUsesAgentSteps(
    run,
    settings,
    loadTestSuites(run.environment),
    loadTemplates()
  );
  const tiers = run.tiers.map((tier) => tier.name).join(", ");
  const reason =
    settings === null
      ? "AI is off for this run"
      : settings.agent === null
      ? "no ai.agent section in nemo.config.yaml"
      : usesAgent
      ? `a test of the tiers ${tiers} uses agent`
      : `no test of the tiers ${tiers} uses agent`;
  return {
    usesAgent,
    line: `agent steps: ${usesAgent ? "yes" : "no"} (${reason})`,
  };
}

export async function main(): Promise<number> {
  const { usesAgent, line } = runUsesAgent();
  console.log(line);
  return usesAgent ? 0 : 1;
}

runWhenMain(__filename, main);
