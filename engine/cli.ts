#!/usr/bin/env node
import fs from "node:fs";
import { z } from "zod";
import { COMMANDS } from "./cli/commands";
import { findProjectRoot, NoProjectError, packagePath } from "./paths";
import { runWhenMain } from "./scripts/cli-options";
import type { ICliCommand } from "./types";

// nemo: every engine command, run in the user's project (nemo.config.yaml here or above).
//   nemo <command> [arguments]   nemo help   nemo --version

const HELP_WORDS = new Set(["help", "--help", "-h"]);
const VERSION_WORDS = new Set(["--version", "-v"]);

const packageSchema = z.object({ version: z.string() });

export interface ICliOptions {
  commands: Record<string, ICliCommand>;
  // The project's root for this cwd, or null: outside a project.
  findProject: () => string | null;
  print: (text: string) => void;
  printError: (text: string) => void;
}

/** nemo-qa's version, from its package.json. */
export function packageVersion(): string {
  return packageSchema.parse(
    JSON.parse(fs.readFileSync(packagePath("package.json"), "utf8"))
  ).version;
}

/** The help: every command with its summary. */
export function helpText(commands: Record<string, ICliCommand>): string {
  const width = Math.max(...Object.keys(commands).map((name) => name.length));
  return [
    `nemo ${packageVersion()}: end-to-end tests in YAML, run by Playwright`,
    "",
    "Usage: nemo <command> [arguments]",
    "",
    ...Object.entries(commands).map(
      ([name, command]) => `  ${name.padEnd(width)}  ${command.summary}`
    ),
    "",
    "  help, --version",
  ].join("\n");
}

/** Runs one command line and returns its exit code: 2 for an unknown command, 1 outside a project. */
export async function runCli(
  argv: readonly string[],
  options: ICliOptions
): Promise<number> {
  const [name, ...rest] = argv;
  if (name === undefined || HELP_WORDS.has(name)) {
    options.print(helpText(options.commands));
    return 0;
  }
  if (VERSION_WORDS.has(name)) {
    options.print(packageVersion());
    return 0;
  }
  const command = options.commands[name];
  if (command === undefined) {
    options.printError(
      `Unknown command "${name}".\n\n${helpText(options.commands)}`
    );
    return 2;
  }
  if (command.needsProject) {
    const root = options.findProject();
    if (root === null) {
      options.printError(new NoProjectError(process.cwd()).message);
      return 1;
    }
    // The engine and every process it starts work in this project.
    process.env.NEMO_ROOT = root;
  }
  return command.run(rest);
}

runWhenMain(__filename, (argv) =>
  runCli(argv, {
    commands: COMMANDS,
    findProject: () => findProjectRoot(process.cwd(), process.env),
    print: (text) => console.log(text),
    printError: (text) => console.error(text),
  })
);
