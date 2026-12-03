// Whether this run's tests use `agent` steps (ci/run.sh installs Hermes only then). E2E_ENV,
// E2E_PROFILE and E2E_STORED_TESTS pick the selection as they do for Playwright. Prints
// `agent steps: yes|no (<why>)`; exits 0 for yes, 1 for no.
import { runUsesAgentSteps } from "../engine/ai/global-setup";
import { resolveAiSettings } from "../engine/ai/settings";
import { loadTestSuites } from "../engine/loader";
import { selectRun } from "../engine/run-selection";
import { loadTemplates } from "../engine/templates";

const run = selectRun();
const settings = resolveAiSettings(run.environment.name, run.profileName);
const usesAgent = runUsesAgentSteps(
  run,
  settings,
  loadTestSuites(run.environment),
  loadTemplates()
);

function reason(): string {
  if (settings === null) {
    return "AI is off for this run";
  }
  if (settings.agent === null) {
    return "no ai.agent section in e2e.config.yaml";
  }
  const tiers = run.tiers.map((tier) => tier.name).join(", ");
  return usesAgent
    ? `a test of the tiers ${tiers} uses agent`
    : `no test of the tiers ${tiers} uses agent`;
}

console.log(`agent steps: ${usesAgent ? "yes" : "no"} (${reason()})`);
process.exit(usesAgent ? 0 : 1);
