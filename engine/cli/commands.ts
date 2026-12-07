import path from "node:path";
import { findProjectRoot, projectRoot } from "../paths";
import { optionValue } from "../scripts/cli-options";
import type { ICliCommand, IProcessCommand, ISpawner } from "../types";
import {
  browsersInstall,
  playwrightCli,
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

// `nemo report`: the project's last report, or with --dir the one in a folder (nemo check's), in
// or out of a project.
function reportCommand(argv: readonly string[]): IProcessCommand {
  const folder = optionValue(argv, "--dir");
  if (folder === null) {
    return playwrightCommand(
      ["show-report", path.join(projectRoot(), "reports", "html"), ...argv],
      projectRoot()
    );
  }
  const index = argv.indexOf("--dir");
  const rest = argv.filter((_arg, at) => at !== index && at !== index + 1);
  return {
    program: process.execPath,
    args: [playwrightCli(), "show-report", path.resolve(folder), ...rest],
    cwd: process.cwd(),
    env: process.env,
  };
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
    check: {
      summary:
        "check <url> [--pages n] [--no-phone] [--ai] [--save dir] [--json file]: nemo on any site, no config",
      // It runs a project of its own and ignores the one it is started in.
      needsProject: false,
      run: async (argv) =>
        (await import("../scripts/check.ts")).main(argv, spawner),
    },
    agent: {
      summary:
        'agent <url> "what to check" [--path p] [--desktop] [--fail-if t] [--check q] [--report file.html]: the AI agent on any site, no config',
      // Like check: a project of its own, whatever folder it is started in.
      needsProject: false,
      run: async (argv) =>
        (await import("../scripts/agent.ts")).main(argv, spawner),
    },
    mcp: {
      summary:
        "mcp [--max-spend 2.00]: an MCP server on stdio for coding agents (check, agent, the project's tests)",
      // Its project, when a tool needs one, is the folder it starts in or the tool's `project`.
      needsProject: false,
      run: async (argv) => (await import("../scripts/mcp.ts")).main(argv),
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
      summary:
        "report [--dir folder]: open the last run's HTML report (or the one in a folder)",
      needsProject: (argv) => optionValue(argv, "--dir") === null,
      run: (argv) => spawner(reportCommand(argv)),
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
