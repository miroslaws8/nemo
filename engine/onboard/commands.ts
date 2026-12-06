import { spawn, spawnSync } from "node:child_process";
import { projectRootOrNull } from "../paths";
import type { ICommandResult } from "../types";

const TAIL_LINES = 12;

/** Runs a command in the project (else the current folder), capturing its output; never throws. */
export function runCaptured(
  command: string,
  args: string[],
  environment: NodeJS.ProcessEnv = process.env
): Promise<ICommandResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: projectRootOrNull() ?? process.cwd(),
      env: environment,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const collect = (chunk: Buffer): void => {
      output += chunk.toString();
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    const finish = (ok: boolean, extra: string): void => {
      const lines = `${output}${extra}`.trimEnd().split("\n");
      resolve({ ok, tail: lines.slice(-TAIL_LINES).join("\n") });
    };
    child.on("error", (error) => finish(false, `\n${error.message}`));
    child.on("close", (code) => finish(code === 0, ""));
  });
}

/** Runs a command with the terminal attached (its output and colours show); true when it exits 0. */
export function runInherited(
  command: string,
  args: string[]
): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: projectRootOrNull() ?? process.cwd(),
      stdio: "inherit",
    });
    child.on("error", () => resolve(false));
    child.on("close", (code) => resolve(code === 0));
  });
}

/** The first line a command prints, or null when it is not installed or fails. */
export function commandVersion(command: string, args: string[]): string | null {
  const result = spawnSync(command, args, { encoding: "utf8" });
  if (result.error !== undefined || result.status !== 0) {
    return null;
  }
  return result.stdout.trim().split("\n")[0] ?? null;
}
