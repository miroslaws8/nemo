import { NoProjectError } from "../paths";
import { needsProject } from "./needs-project";
import type { ICiScript } from "../ci/processes";
import type { ICliCommand, ICliOptions, ISpawner } from "../types";

// `nemo ci <command>`: what a pipeline runs (the workflows `nemo init --ci github|bitbucket`
// writes). The scripts that send a run to the QA console or post to Slack need no project (they
// read its reports/ when there is one); everything else runs in the project.

function usage(commands: Record<string, ICliCommand>): string {
  const width = Math.max(...Object.keys(commands).map((name) => name.length));
  return [
    "Usage: nemo ci <command> [arguments]",
    "",
    ...Object.entries(commands).map(
      ([name, command]) => `  ${name.padEnd(width)}  ${command.summary}`
    ),
  ].join("\n");
}

// The project, or the cwd for a script that also runs outside one.
function here(): string {
  return process.env.NEMO_ROOT ?? process.cwd();
}

/** The `nemo ci` commands, with the spawner that starts their processes (tests pass a fake one). */
export function createCiCommands(
  spawner: ISpawner
): Record<string, ICliCommand> {
  const script = async (name: ICiScript, argv: string[]): Promise<number> => {
    const { ciScript } = await import("../ci/processes.ts");
    return spawner(ciScript(name, argv, here()));
  };
  return {
    run: {
      summary:
        "[--no-wait] wait for the deploy, then run the tests (E2E_ENV, E2E_PROFILE; live in the console with QA_CONSOLE_INGEST_*)",
      needsProject: true,
      run: async (argv) =>
        (await import("../ci/run.ts")).ciRun(argv, here(), spawner),
    },
    validate: {
      summary:
        "nemo validate, then every environment × profile is listed (no browser, no credentials)",
      needsProject: true,
      run: async () => (await import("../ci/checks.ts")).ciValidate(here()),
    },
    sweep: {
      summary:
        "sign in and delete leftover test data on each of E2E_SWEEP_ENVS (default: staging prod)",
      needsProject: true,
      run: async () => (await import("../ci/checks.ts")).ciSweep(here()),
    },
    ingest: {
      summary:
        "wait | follow | report | agents [--after-deploy]: send the run to the QA console",
      needsProject: false,
      run: (argv) => script("ingest", argv),
    },
    "stored-tests": {
      summary:
        "fetch the console's stored tests for E2E_ENV into reports/stored-tests",
      needsProject: false,
      run: (argv) => script("ingest", ["stored-tests", ...argv]),
    },
    "wait-for-deploy": {
      summary:
        "wait until E2E_EXPECT_FRONTEND_BUILD / _API_BUILD serve (reports/ready.json)",
      needsProject: true,
      run: async () => (await import("../ci/wait-for-deploy.ts")).main(),
    },
    "notify-slack": {
      summary:
        "post the run's outcome to SLACK_WEBHOOK_URL (failures; a success with E2E_NOTIFY_SUCCESS=true)",
      needsProject: false,
      run: (argv) => script("notify-slack", argv),
    },
    "uses-agent": {
      summary:
        "exit 0 when the selected tests use agent steps, 1 when they do not",
      needsProject: true,
      run: async () => (await import("../ci/uses-agent.ts")).main(),
    },
    "install-hermes": {
      summary:
        "install Hermes at the pinned commit (cached) and print its binary, for QA_HERMES",
      needsProject: false,
      run: async () => (await import("../ci/install-hermes.ts")).main(),
    },
  };
}

/** Runs `nemo ci <argv>`: 2 for an unknown command, 1 for a project command outside a project. */
export async function runCi(
  argv: readonly string[],
  options: ICliOptions
): Promise<number> {
  const [name, ...rest] = argv;
  const command = name === undefined ? undefined : options.commands[name];
  if (command === undefined) {
    options.printError(
      `${name === undefined ? "" : `Unknown ci command "${name}".\n\n`}${usage(
        options.commands
      )}`
    );
    return 2;
  }
  const root = options.findProject();
  if (root !== null) {
    // The command and every process it starts work in this project.
    process.env.NEMO_ROOT = root;
  } else if (needsProject(command, rest)) {
    options.printError(new NoProjectError(process.cwd()).message);
    return 1;
  }
  return command.run(rest);
}
