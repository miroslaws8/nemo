import path from "node:path";
import { projectRoot } from "../paths";
import type { ICliCommand, ISpawner } from "../types";
import { playwrightCommand, playwrightTest, spawnInherit } from "./playwright";

// What `nemo <command>` runs. Each command loads its code only when it runs, so `nemo --version`
// and `nemo help` start fast and work outside a project.

/** The commands, with the spawner that starts Playwright (tests pass a fake one). */
export function createCommands(spawner: ISpawner): Record<string, ICliCommand> {
  return {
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
      run: (argv) => spawner(playwrightTest(argv, projectRoot())),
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
      summary: "write the editor's JSON schemas",
      needsProject: true,
      run: async () => (await import("../scripts/generate-schema.ts")).main(),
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
    record: {
      summary: "a recording session for the QA console (NDJSON on stdin)",
      needsProject: true,
      run: async (argv) => (await import("../scripts/record.ts")).main(argv),
    },
  };
}

export const COMMANDS: Record<string, ICliCommand> =
  createCommands(spawnInherit);
