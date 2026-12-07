import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { playwrightTest } from "../cli/playwright";
import type { ISpawner } from "../types";
import { installHermes } from "./install-hermes";
import { ciScript } from "./processes";
import { runUsesAgent } from "./uses-agent";
import { main as waitForDeploy } from "./wait-for-deploy";

// `nemo ci run`: a CI test run (E2E_ENV and E2E_PROFILE come from the pipeline). It waits until the
// deploy that triggered it is serving, takes the console's stored tests when the pipeline has
// QA_CONSOLE_INGEST_URL and QA_CONSOLE_INGEST_TOKEN, installs Hermes only when the selected tests
// use `agent`, and runs the tests; with the console, it first waits for its turn on the
// environment and sends the run live meanwhile (it never fails the run).

const readySchema = z.object({ outcome: z.string() });

function hasConsole(env: NodeJS.ProcessEnv): boolean {
  return (
    (env.QA_CONSOLE_INGEST_URL?.trim() ?? "") !== "" &&
    (env.QA_CONSOLE_INGEST_TOKEN?.trim() ?? "") !== ""
  );
}

function readyOutcome(root: string): string | null {
  try {
    const parsed = readySchema.safeParse(
      JSON.parse(
        fs.readFileSync(path.join(root, "reports", "ready.json"), "utf8")
      )
    );
    return parsed.success ? parsed.data.outcome : null;
  } catch {
    return null;
  }
}

/**
 * Runs the tests of this CI step in `root`; resolves with the exit code. `--no-wait`: no deploy to
 * wait for (a site that serves no /version.json, like the demo's).
 */
export async function ciRun(
  argv: readonly string[],
  root: string,
  spawner: ISpawner
): Promise<number> {
  const waits = !argv.includes("--no-wait");
  const waited = waits ? await waitForDeploy() : 0;
  if (waited !== 0) {
    return waited;
  }
  // What this wait found (a ready.json left by an earlier run means nothing without it).
  if (waits && readyOutcome(root) === "superseded") {
    console.log(
      "A newer build is already serving; its own run tests it — skipping this one."
    );
    return 0;
  }

  // The tests written in the console's store, pinned to this CI run. A console that does not
  // answer leaves only a warning: the project's tests run all the same.
  const live = hasConsole(process.env);
  if (live) {
    await spawner(ciScript("ingest", ["stored-tests"], root));
    if (
      fs.existsSync(
        path.join(root, "reports", "stored-tests", "stored-tests.json")
      )
    ) {
      process.env.E2E_STORED_TESTS = path.join(root, "reports", "stored-tests");
    }
  }

  // Hermes only for a run whose selected tests use `agent`: a run without pays nothing.
  const agent = runUsesAgent();
  console.log(agent.line);
  if (agent.usesAgent) {
    process.env.QA_HERMES = await installHermes();
  }

  if (!live) {
    return spawner(playwrightTest([], root));
  }
  process.env.E2E_LIVE = "1";
  for (const stale of ["events.ndjson", "shots", "console-stream.json"]) {
    fs.rmSync(path.join(root, "reports", stale), {
      recursive: true,
      force: true,
    });
  }
  // Not alongside a run someone started in the console on this environment: the same QA account.
  await spawner(ciScript("ingest", ["wait"], root));
  const followCommand = ciScript("ingest", ["follow"], root);
  const follower = spawn(followCommand.program, followCommand.args, {
    cwd: followCommand.cwd,
    env: followCommand.env,
    stdio: "inherit",
  });
  const followed = new Promise<void>((resolve) => {
    follower.on("close", () => resolve());
    follower.on("error", () => resolve());
  });
  const status = await spawner(playwrightTest([], root));
  // The follower sends what is left (at most a minute), then stops.
  follower.kill("SIGTERM");
  await followed;
  return status;
}
