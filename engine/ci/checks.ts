import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { playwrightTest, runInherit } from "../cli/playwright";
import { loadE2eConfig } from "../config";
import { main as validate } from "../scripts/validate";
import { nemoCommand, runQuiet } from "./processes";

// `nemo ci validate` (every push and pull request: no browser run, no credentials, nothing
// deployed) and `nemo ci sweep` (the scheduled cleanup of the test user's leftover data).

const DEFAULT_SWEEP_ENVIRONMENTS = "staging prod";

/** nemo validate, then Playwright builds every environment × profile (its projects and their order). */
export async function ciValidate(root: string): Promise<number> {
  const valid = await validate();
  if (valid !== 0) {
    return valid;
  }
  const config = loadE2eConfig();
  const environments = Object.keys(config.environments);
  const profiles = Object.keys(config.profiles);
  // CI=1 as in a pipeline: listing never trips the AI start check (it runs as global setup).
  const base = { ...process.env, CI: "1" };
  for (const environment of environments) {
    for (const profile of profiles) {
      console.log(`--list: ${environment} × ${profile}`);
      const code = runQuiet(
        playwrightTest(["--list"], root, {
          ...base,
          E2E_ENV: environment,
          E2E_PROFILE: profile,
        })
      );
      if (code !== 0) {
        return code;
      }
    }
  }
  // A console run builds too: its own folder (E2E_RUN_DIR) and the live event reporter.
  const [environment] = environments;
  if (environment !== undefined) {
    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-run-"));
    try {
      console.log(`--list: ${environment} in a console run's folder`);
      const code = runQuiet(
        playwrightTest(["--list"], root, {
          ...base,
          E2E_ENV: environment,
          E2E_RUN_DIR: runDir,
        })
      );
      if (code !== 0) {
        return code;
      }
    } finally {
      fs.rmSync(runDir, { recursive: true, force: true });
    }
  }
  console.log("All checks passed.");
  return 0;
}

/**
 * Deletes the test user's leftover test data (the sweeper in nemo.config.yaml) on each
 * environment of E2E_SWEEP_ENVS (default: staging prod): it signs in, then `nemo sweep --apply`.
 */
export async function ciSweep(root: string): Promise<number> {
  const environments = (
    process.env.E2E_SWEEP_ENVS?.trim() || DEFAULT_SWEEP_ENVIRONMENTS
  )
    .split(/\s+/)
    .filter((name) => name !== "");
  for (const environment of environments) {
    console.log(`=== ${environment} ===`);
    const env = { ...process.env, E2E_ENV: environment };
    const signedIn = runInherit(
      playwrightTest([`--project=${environment}:login`], root, env)
    );
    if (signedIn !== 0) {
      return signedIn;
    }
    const swept = runInherit(
      nemoCommand(["sweep", "--env", environment, "--apply"], root, env)
    );
    if (swept !== 0) {
      return swept;
    }
  }
  return 0;
}
