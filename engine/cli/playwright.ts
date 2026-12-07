import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import type { IProcessCommand, ISpawner } from "../types";

// Playwright runs from nemo-qa's own @playwright/test with the engine's config, in the project:
// `nemo test`, `ui`, `author` and `report` all start it this way.

/** The CLI of the @playwright/test nemo-qa depends on. */
export function playwrightCli(): string {
  return require.resolve("@playwright/test/cli");
}

/** The engine's Playwright config: engine/playwright.config.ts, or dist/engine/…js in the package. */
export function playwrightConfig(): string {
  return path.join(
    __dirname,
    "..",
    `playwright.config${path.extname(__filename)}`
  );
}

/**
 * A Playwright command line (its arguments after the CLI) with the engine's config: `test …`
 * gets `--config <engine config>` after the subcommand; any other command is left as it is.
 */
export function withEngineConfig(
  args: readonly string[],
  config: string = playwrightConfig()
): string[] {
  const [command, ...rest] = args;
  return command === "test"
    ? [command, "--config", config, ...rest]
    : [...args];
}

/** `playwright test` with the engine's config and the person's arguments, run in the project. */
export function playwrightTest(
  argv: readonly string[],
  root: string,
  env: NodeJS.ProcessEnv = process.env
): IProcessCommand {
  return {
    program: process.execPath,
    args: [playwrightCli(), ...withEngineConfig(["test", ...argv])],
    cwd: root,
    env: { ...env, NEMO_ROOT: root },
  };
}

/** Another Playwright command (show-report), in the project. */
export function playwrightCommand(
  argv: readonly string[],
  root: string
): IProcessCommand {
  return {
    program: process.execPath,
    args: [playwrightCli(), ...argv],
    cwd: root,
    env: { ...process.env, NEMO_ROOT: root },
  };
}

/** Chromium of nemo-qa's own Playwright (`nemo install-browsers`, `nemo init`), in `cwd`. */
export function browsersInstall(
  argv: readonly string[],
  cwd: string = process.cwd()
): IProcessCommand {
  return {
    program: process.execPath,
    args: [playwrightCli(), "install", "chromium", ...argv],
    cwd,
    env: process.env,
  };
}

/** Starts a command on this terminal and resolves with its exit code (a signal: 1). */
export const spawnInherit: ISpawner = (command) =>
  new Promise((resolve) => {
    const child = spawn(command.program, command.args, {
      cwd: command.cwd,
      env: command.env,
      stdio: [command.stdin ?? "inherit", "inherit", "inherit"],
    });
    child.on("error", (error) => {
      console.error(error.message);
      resolve(1);
    });
    child.on("close", (code) => resolve(code ?? 1));
  });

/** The same, waiting in place: for scripts that run Playwright between their own steps. */
export function runInherit(command: IProcessCommand): number {
  const result = spawnSync(command.program, command.args, {
    cwd: command.cwd,
    env: command.env,
    stdio: [command.stdin ?? "inherit", "inherit", "inherit"],
  });
  return result.status ?? 1;
}
