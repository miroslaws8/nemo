import path from "node:path";
import { findProjectRoot, projectRoot } from "../paths";
import type { ICliCommand, ISpawner } from "../types";
import {
  browsersInstall,
  playwrightCommand,
  playwrightTest,
  spawnInherit,
} from "./playwright";

// The editor's schemas follow the project's steps and tiers: written when stale, never a failure
// (a config that does not load is the run's own error to report).
async function refreshSchemas(root: string): Promise<void> {
  try {
    (await import("../json-schemas.ts")).ensureSchemas(root);
  } catch {
    return;
  }
}

// What `nemo <command>` runs. Each command loads its code only when it runs, so `nemo --version`
// and `nemo help` start fast and work outside a project.

/** The commands, with the spawner that starts Playwright (tests pass a fake one). */
export function createCommands(spawner: ISpawner): Record<string, ICliCommand> {
  return {
    init: {
      summary:
        "init [--example] [--yes] [--no-install]: make this folder a nemo project",
      needsProject: false,
      run: async (argv) => (await import("../scripts/init.ts")).main(argv),
    },
    "install-browsers": {
      summary:
        "install-browsers [--with-deps]: Chromium of the Playwright nemo-qa runs",
      needsProject: false,
      run: (argv) => spawner(browsersInstall(argv)),
    },
    env: {
      summary: "env add: add an environment to the config, with questions",
      needsProject: true,
      run: async (argv) => {
        if (argv[0] !== "add") {
          console.error("Usage: nemo env add");
          return 2;
        }
        return (await import("../scripts/onboard.ts")).main(["env"]);
      },
    },
    test: {
      summary:
        "run the tests (Playwright's arguments: --grep, --headed, --list, …)",
      needsProject: true,
      run: async (argv) => {
        const root = projectRoot();
        await refreshSchemas(root);
        return spawner(playwrightTest(argv, root));
      },
    },
    validate: {
      summary: "check the config, tests, templates and skills offline",
      needsProject: true,
      run: async () => (await import("../scripts/validate.ts")).main(),
    },
    new: {
      summary: 'new <tier> <path> ["Suite"]: a test file from a scaffold',
      needsProject: true,
      run: async (argv) => (await import("../scripts/new-test.ts")).main(argv),
    },
    author: {
      summary: 'author [--env e] "what to check": AI writes a test',
      needsProject: true,
      run: async (argv) => (await import("../scripts/author.ts")).main(argv),
    },
    sweep: {
      summary: "sweep --env e [--apply]: find (and delete) leftover test data",
      needsProject: true,
      run: async (argv) => (await import("../scripts/sweep.ts")).main(argv),
    },
    schema: {
      summary: "write the editor's JSON schemas into .nemo/schema",
      needsProject: true,
      run: async (argv) =>
        (await import("../scripts/generate-schema.ts")).main(argv),
    },
    skills: {
      summary: "write each Hermes skill's SKILL.md from its skill.yaml",
      needsProject: true,
      run: async () => (await import("../scripts/build-skills.ts")).main(),
    },
    ui: {
      summary: "Playwright's UI mode for one environment",
      needsProject: true,
      run: async (argv) => (await import("../scripts/ui.ts")).main(argv),
    },
    report: {
      summary: "open the last run's HTML report",
      needsProject: true,
      run: (argv) =>
        spawner(
          playwrightCommand(
            [
              "show-report",
              path.join(projectRoot(), "reports", "html"),
              ...argv,
            ],
            projectRoot()
          )
        ),
    },
    console: {
      summary:
        "console [--port p] [--check]: the QA console for this project (nemo-qa-console)",
      needsProject: true,
      run: async (argv) => {
        const root = projectRoot();
        const { consoleCommand, installedConsole } = await import(
          "./console.ts"
        );
        const { packageVersion } = await import("../package-info.ts");
        return spawner(
          consoleCommand(argv, root, installedConsole(root), packageVersion())
        );
      },
    },
    record: {
      summary: "a recording session for the QA console (NDJSON on stdin)",
      needsProject: true,
      run: async (argv) => (await import("../scripts/record.ts")).main(argv),
    },
    ci: {
      summary:
        "ci <run|validate|sweep|ingest|stored-tests|wait-for-deploy|notify-slack|uses-agent|install-hermes>: what CI runs",
      // Some of its commands run outside a project too: `nemo ci` decides per command.
      needsProject: false,
      run: async (argv) => {
        const { createCiCommands, runCi } = await import("./ci.ts");
        return runCi(argv, {
          commands: createCiCommands(spawner),
          findProject: () => findProjectRoot(process.cwd(), process.env),
          print: (text) => console.log(text),
          printError: (text) => console.error(text),
        });
      },
    },
  };
}

export const COMMANDS: Record<string, ICliCommand> =
  createCommands(spawnInherit);
