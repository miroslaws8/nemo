import { spawn, type ChildProcess } from "node:child_process";
import type { ICapturedRun, IProcessCommand, ISpawner } from "../types";

// How nemo mcp starts processes. stdout is the protocol's, so no child ever writes to it: each
// child's output is piped, line by line, to a callback (stderr, the progress). A child runs in a
// process group of its own, so a cancelled call stops it and everything it started (Playwright's
// workers, the browsers, Hermes): SIGINT to the group first, which lets Playwright end its run,
// then SIGKILL after a grace period. The server stops every child still running when it exits.

/** How long a stopped child has to end before it is killed. */
export const STOP_GRACE_MS = 5_000;

const ANSI_CODES = /\u001b\[[0-9;?]*[A-Za-z]/g;
const running = new Set<ChildProcess>();

function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined || child.exitCode !== null) {
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    child.kill(signal);
  }
}

/** Stops a child and its group: SIGINT, then SIGKILL when it is still there after the grace. */
export function stopChild(
  child: ChildProcess,
  graceMs: number = STOP_GRACE_MS
): void {
  signalGroup(child, "SIGINT");
  const timer = setTimeout(() => signalGroup(child, "SIGKILL"), graceMs);
  timer.unref();
  child.once("close", () => clearTimeout(timer));
}

/** Stops every child the server started (it is shutting down). */
export function stopAllChildren(): void {
  for (const child of running) {
    signalGroup(child, "SIGKILL");
  }
}

// Calls `onLine` with each line of a stream, ANSI codes removed.
function eachLine(
  stream: NodeJS.ReadableStream | null,
  onLine: (line: string) => void
): void {
  if (stream === null) {
    return;
  }
  let pending = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => {
    const lines = `${pending}${chunk}`.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      onLine(line.replace(ANSI_CODES, "").trimEnd());
    }
  });
  stream.on("end", () => {
    if (pending !== "") {
      onLine(pending.replace(ANSI_CODES, "").trimEnd());
    }
  });
}

/**
 * Runs a command with its output piped: each line of both streams to `onLine`; resolves with its
 * exit code (a signal or a failed start: 1) and its stdout. An aborted signal stops it.
 */
export function runPiped(
  command: IProcessCommand,
  signal: AbortSignal | null,
  onLine: (line: string) => void
): Promise<ICapturedRun> {
  return new Promise((resolve) => {
    if (signal?.aborted === true) {
      resolve({ code: 1, stdout: "" });
      return;
    }
    const child = spawn(command.program, command.args, {
      cwd: command.cwd,
      env: command.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    running.add(child);
    const stop = (): void => stopChild(child);
    signal?.addEventListener("abort", stop, { once: true });
    let stdout = "";
    child.stdout?.on("data", (chunk: string | Buffer) => {
      stdout += chunk.toString();
    });
    eachLine(child.stdout, onLine);
    eachLine(child.stderr, onLine);
    child.on("error", (error) => {
      onLine(error.message);
      running.delete(child);
      resolve({ code: 1, stdout });
    });
    child.on("close", (code) => {
      running.delete(child);
      signal?.removeEventListener("abort", stop);
      resolve({ code: code ?? 1, stdout });
    });
  });
}

/** A spawner for the engine's runs (check, agent) inside a tool call: piped, stopped on abort. */
export function pipedSpawner(
  signal: AbortSignal | null,
  onLine: (line: string) => void
): ISpawner {
  return async (command) => (await runPiped(command, signal, onLine)).code;
}
