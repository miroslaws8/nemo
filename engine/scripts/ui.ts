import { playwrightTest, runInherit } from "../cli/playwright";
import { selectedEnvironmentName } from "../environment";
import { projectRoot } from "../paths";
import { resolveRun, selectedProfileName } from "../run-selection";
import { optionValue, runWhenMain } from "./cli-options";

// Playwright's UI mode for one environment: the live test tree with each YAML step, stop, re-run
// of any test or of the failed ones, watch mode and the trace of every run.
//   nemo ui [--env staging] [--profile post-deploy] [--confirm prod]
// It logs in first: UI mode runs the login setup project only when it is ticked in its filter.

function runPlaywright(args: string[], env: NodeJS.ProcessEnv): number {
  return runInherit(playwrightTest(args, projectRoot(), env));
}

export async function main(argv: string[]): Promise<number> {
  const environmentName = (
    optionValue(argv, "--env") ?? selectedEnvironmentName()
  ).toLowerCase();
  const profileName = (
    optionValue(argv, "--profile") ?? selectedProfileName()
  ).toLowerCase();
  const run = resolveRun(environmentName, profileName);

  if (
    run.environment.guarded &&
    optionValue(argv, "--confirm") !== environmentName
  ) {
    console.error(
      `${environmentName} is guarded: its runs write real data with the shared QA account. Add --confirm ${environmentName} to go on.`
    );
    return 1;
  }

  const env = {
    ...process.env,
    E2E_ENV: environmentName,
    E2E_PROFILE: profileName,
  };

  // The line reporter keeps the last full run's HTML report in place.
  console.log(`Logging in to ${environmentName}…`);
  const loginStatus = runPlaywright(
    [`--project=${environmentName}:login`, "--reporter=line"],
    env
  );
  if (loginStatus !== 0) {
    return loginStatus;
  }

  console.log(
    `UI mode: ${environmentName} × ${profileName} — press Ctrl+C here to close it.`
  );
  return runPlaywright(
    ["--ui", "--ui-host", "127.0.0.1", "--ui-port", "0"],
    env
  );
}

runWhenMain(__filename, main);
