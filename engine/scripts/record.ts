import readline from "node:readline";
import { chromium, type Browser } from "@playwright/test";
import { resolveAiSettings } from "../ai/settings";
import { DEFAULT_AUTHOR_IGNORE_WRITES } from "../ai/settings-schema";
import { loadE2eConfig } from "../config";
import { buildEnvironment } from "../environment";
import {
  RECORDER_EXIT_CODES,
  recorderCommandSchema,
} from "../recorder/protocol";
import { RecorderSession } from "../recorder/session";
import { addressRefusal } from "../recorder/site-guard";
import type { IEnvironment, IRecorderMessage } from "../types";
import { optionValue, runWhenMain } from "./cli-options";

// A recording session for the QA console (console/server/recorder/ starts it):
//   node --import tsx engine/scripts/record.ts --env <name> [--path /start]
// Commands come as NDJSON on stdin (recorderCommandSchema), messages go as NDJSON on stdout
// (recorderMessageSchema). It ends on `stop` or the end of stdin (exit 0), a line it cannot read
// (`failed`, exit 2), a missing or expired session (`needs-login`, exit 3), or a failure (`failed`,
// exit 1). It writes nothing else: no logs, and never what was typed.

type IExitCode = (typeof RECORDER_EXIT_CODES)[keyof typeof RECORDER_EXIT_CODES];

// The process exits once its last line is out, even if something keeps it alive.
const EXIT_GRACE_MS = 10_000;

let stdoutOpen = true;

function send(message: IRecorderMessage): void {
  // A reader that cannot keep up misses frames, never another message.
  if (
    !stdoutOpen ||
    (message.type === "frame" && process.stdout.writableNeedDrain)
  ) {
    return;
  }
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Why a line is not a command: where and what kind of problem, never the line's text (it may be
// typed text, a password included).
function lineProblem(text: string, lineNumber: number): string | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return `line ${lineNumber} is not JSON`;
  }
  const parsed = recorderCommandSchema.safeParse(value);
  if (parsed.success) {
    return null;
  }
  const places = parsed.error.issues
    .map((issue) => `${issue.path.join(".") || "(line)"}: ${issue.code}`)
    .join("; ");
  return `line ${lineNumber} is not a recorder command (${places})`;
}

function environmentOf(argv: string[]): IEnvironment | string {
  const name = optionValue(argv, "--env");
  if (name === null || name === "") {
    return "--env <name> is required";
  }
  try {
    return buildEnvironment(name);
  } catch (error: unknown) {
    return messageOf(error);
  }
}

function ignoredWrites(environment: IEnvironment): RegExp[] {
  const settings = resolveAiSettings(
    environment.name,
    loadE2eConfig().default_profile
  );
  return (
    settings?.author?.ignoreWrites ??
    DEFAULT_AUTHOR_IGNORE_WRITES.map((source) => new RegExp(source, "i"))
  );
}

/** Records until stop, the end of stdin or a failure; resolves with the exit code. */
export async function main(argv: string[]): Promise<number> {
  const environment = environmentOf(argv);
  const startPath = optionValue(argv, "--path") ?? "/";
  if (typeof environment === "string") {
    send({ type: "failed", message: environment });
    return RECORDER_EXIT_CODES.badInput;
  }
  const refusal = addressRefusal(startPath, environment.baseUrl);
  if (refusal !== null) {
    send({ type: "failed", message: `--path: ${refusal}` });
    return RECORDER_EXIT_CODES.badInput;
  }
  return new Promise<number>((resolve) =>
    record(environment, startPath, resolve)
  );
}

function record(
  environment: IEnvironment,
  startPath: string,
  ended: (code: number) => void
): void {
  let browser: Browser | null = null;
  let finished = false;
  let needsLogin = false;
  let failed = false;
  const lines = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  const opened: Promise<RecorderSession | null> = chromium
    .launch()
    .then((launched) => {
      browser = launched;
      launched.on("disconnected", () => {
        if (!finished) {
          send({ type: "failed", message: "The recorder's browser closed." });
          void finish(RECORDER_EXIT_CODES.failed);
        }
      });
      return RecorderSession.open(
        launched,
        {
          environment,
          startPath,
          ignoreWrites: ignoredWrites(environment),
        },
        (message) => {
          send(message);
          if (message.type === "needs-login") {
            needsLogin = true;
            void finish(RECORDER_EXIT_CODES.needsLogin);
          }
          if (message.type === "failed" && !failed) {
            failed = true;
            void finish(RECORDER_EXIT_CODES.failed);
          }
        }
      );
    })
    .catch((error: unknown) => {
      send({ type: "failed", message: messageOf(error) });
      void finish(RECORDER_EXIT_CODES.failed);
      return null;
    });

  async function finish(code: IExitCode): Promise<void> {
    if (finished) {
      return;
    }
    finished = true;
    process.exitCode = code;
    ended(code);
    lines.close();
    process.stdin.destroy();
    const session = await opened;
    await session?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
    setTimeout(() => process.exit(code), EXIT_GRACE_MS).unref();
  }

  process.stdout.on("error", () => {
    // The reader is gone (EPIPE): nobody sees the screen any more.
    stdoutOpen = false;
    void finish(RECORDER_EXIT_CODES.done);
  });

  let lineNumber = 0;
  lines.on("line", (text) => {
    lineNumber += 1;
    if (finished || text.trim() === "") {
      return;
    }
    const problem = lineProblem(text, lineNumber);
    if (problem !== null) {
      send({ type: "failed", message: problem });
      void finish(RECORDER_EXIT_CODES.badInput);
      return;
    }
    const command = recorderCommandSchema.parse(JSON.parse(text));
    if (command.type === "stop") {
      void finish(RECORDER_EXIT_CODES.done);
      return;
    }
    void opened.then((session) => session?.handle(command));
  });
  lines.on("close", () => {
    void finish(
      needsLogin ? RECORDER_EXIT_CODES.needsLogin : RECORDER_EXIT_CODES.done
    );
  });
}

runWhenMain(__filename, main);
