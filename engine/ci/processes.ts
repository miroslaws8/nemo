import { spawnSync } from "node:child_process";
import path from "node:path";
import type { IProcessCommand } from "../types";

// The processes `nemo ci` starts: the dependency-free scripts beside this file (ingest,
// notify-slack: .mts in the source, .mjs in the package) and nemo itself, with this Node and its
// flags (tsx's loader when it runs from the source).

const FROM_SOURCE = path.extname(__filename) === ".ts";

/** The dependency-free CI scripts Node runs directly. */
export const CI_SCRIPTS = ["ingest", "notify-slack"] as const;
export type ICiScript = (typeof CI_SCRIPTS)[number];

/** One of CI_SCRIPTS with its arguments, run in `root` (the project, or the cwd outside one). */
export function ciScript(
  name: ICiScript,
  args: readonly string[],
  root: string,
  env: NodeJS.ProcessEnv = process.env
): IProcessCommand {
  const file = path.join(__dirname, `${name}${FROM_SOURCE ? ".mts" : ".mjs"}`);
  return {
    program: process.execPath,
    args: [...process.execArgv, file, ...args],
    cwd: root,
    env: { ...env },
  };
}

/** `nemo <args>` in a process of its own, run in the project. */
export function nemoCommand(
  args: readonly string[],
  root: string,
  env: NodeJS.ProcessEnv = process.env
): IProcessCommand {
  const cli = path.join(__dirname, "..", `cli${FROM_SOURCE ? ".ts" : ".js"}`);
  return {
    program: process.execPath,
    args: [...process.execArgv, cli, ...args],
    cwd: root,
    env: { ...env, NEMO_ROOT: root },
  };
}

/** Runs a command and waits; its output is dropped, its errors shown. Returns its exit code. */
export function runQuiet(command: IProcessCommand): number {
  const result = spawnSync(command.program, command.args, {
    cwd: command.cwd,
    env: command.env,
    stdio: ["ignore", "ignore", "inherit"],
  });
  return result.status ?? 1;
}
