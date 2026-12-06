import { spawn } from "node:child_process";
import readline from "node:readline";
import { z } from "zod";
import { packagePath, projectRoot } from "../../../engine/paths";
import { recorderMessageSchema } from "../../../engine/recorder/protocol";
import type { IRecorderCommand, IRecorderMessage } from "../../../engine/types";
import { killTree } from "../process-control";
import { cleanEnvironment } from "../sweep-runner";
import type { IRecorderProcess } from "../types";

// engine/scripts/record.ts as the console's own code (as a cleanup is): the console's engine and
// the console's shared sessions, never a branch's. Commands go as NDJSON on its stdin, messages
// come as NDJSON on its stdout. Not detached: if the console dies, its stdin ends and it stops.

const lineTypeSchema = z.object({ type: z.string().regex(/^[a-z-]{1,40}$/) });

// What a line that is not a message was, for the log: its type at most, never what it holds
// (a step may carry typed text).
function lineKind(line: string): string {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return "a line that is not JSON";
  }
  const typed = lineTypeSchema.safeParse(value);
  return typed.success
    ? `a "${typed.data.type}" line that is not a message`
    : "a line with no type";
}

/** Starts a recorder of `env` on `path`; `variables`: what the workspace adds (E2E_AUTH_DIR). */
export function spawnRecorder(
  env: string,
  path: string,
  variables: Record<string, string>
): IRecorderProcess {
  const child = spawn(
    process.execPath,
    [
      "--import",
      "tsx",
      packagePath("engine", "scripts", "record.ts"),
      "--env",
      env,
      "--path",
      path,
    ],
    {
      cwd: projectRoot(),
      env: cleanEnvironment(env, variables),
      stdio: ["pipe", "pipe", "pipe"],
    }
  );
  const messageListeners: ((message: IRecorderMessage) => void)[] = [];
  const exitListeners: ((code: number | null) => void)[] = [];
  let exited = false;
  const exit = (code: number | null): void => {
    if (exited) {
      return;
    }
    exited = true;
    for (const listener of exitListeners) {
      listener(code);
    }
  };

  // A command written as it exits: the exit tells the service.
  child.stdin.on("error", () => undefined);
  child.on("error", (error) => {
    console.error(`recorder (${env}): ${error.message}`);
    if (child.pid === undefined) {
      exit(null);
    }
  });
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    let value: unknown = null;
    try {
      value = JSON.parse(line);
    } catch {
      // lineKind says so.
    }
    const parsed = recorderMessageSchema.safeParse(value);
    if (!parsed.success) {
      console.warn(`recorder (${env}): ${lineKind(line)}`);
      return;
    }
    for (const listener of messageListeners) {
      listener(parsed.data);
    }
  });
  readline.createInterface({ input: child.stderr }).on("line", (line) => {
    console.error(`recorder (${env}): ${line}`);
  });
  // After stdout is read to its end: its last lines (a `failed`, a late step) come first.
  child.on("close", (code) => exit(code));

  return {
    send(command: IRecorderCommand): void {
      if (exited || !child.stdin.writable) {
        return;
      }
      child.stdin.write(`${JSON.stringify(command)}\n`);
    },
    onMessage(listener: (message: IRecorderMessage) => void): void {
      messageListeners.push(listener);
    },
    onExit(listener: (code: number | null) => void): void {
      exitListeners.push(listener);
    },
    // Its Chromium too; a pid it no longer has may be another process's, so not after its exit.
    kill(): void {
      const gone = child.exitCode !== null || child.signalCode !== null;
      if (exited || gone || child.pid === undefined) {
        return;
      }
      killTree(child.pid, () => undefined);
    },
  };
}
