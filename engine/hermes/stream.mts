import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { checkVerdicts, recordedChecks } from "./check-verdict.mts";
import type { IRecordedVerdict, ISkillCheck } from "./check-verdict.mts";
import { tokensOfResult } from "./spend.mts";
import {
  ERROR_LENGTH,
  firstLine,
  isRecord,
  numberOf,
  shorten,
  textOf,
} from "./text.mts";
import type { IRecord } from "./text.mts";

// `hermes chat` and its stream-json: each tool call a step (a title in words, an outcome), the
// verdicts the agent records for the skill's checks, and its answer with the tokens it spent.

const TITLE_LENGTH = 140;
const HERMES_COMMAND_MS = 60_000;

/** The verdict an agent recorded for one check (engine/reporters/live-events.ts → stepAiSchema). */
export interface IStepAi {
  question: string;
  verdict: "pass" | "fail" | "unsure" | null;
  confidence: number | null;
  reason: string | null;
  image: string | null;
}

/** How a tool's result ends its step: failed (error), or done with a note. */
export interface IStepOutcome {
  error: string | null;
  note: string | null;
  // The verdicts the agent recorded for the skill's checks with this call (its terminal
  // `echo "VERDICT <n> …"`, one or several), in order; none for any other call.
  verdicts: IRecordedVerdict[];
}

/** What a step's title and outcome may need of the skill: its checks, from the SKILL.md Hermes reads. */
export interface IStepContext {
  checks: ISkillCheck[];
}

export interface ITokens {
  uncached: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface IChatResult {
  sessionId: string | null;
  exitCode: number | null;
  text: string;
  tokens: ITokens | null;
}

/** What the reader tells of the stream. */
export interface IHermesListener {
  toolStarted(callId: string, title: string): void;
  toolEnded(callId: string, outcome: IStepOutcome, ms: number): void;
  // Hermes started (its subtype and model).
  system(text: string): void;
  // The chat's answer (its whole text: the streamed chunks lose line breaks).
  answered(result: IChatResult): void;
  // A line that is not JSON.
  unparsed(line: string): void;
}

// browser_exec code starts with a "# what this does" comment (the skills ask for one).
function browserTitle(input: IRecord): string {
  const line = firstLine(textOf(input.code)).trim();
  return line.startsWith("#")
    ? line.replace(/^#+\s*/, "")
    : `Run in the browser: ${line}`;
}

function listOf(value: unknown): string {
  const items = Array.isArray(value) ? value : [value];
  return items.filter((item) => typeof item === "string").join(", ");
}

const VAULT_TITLES: Record<string, string> = {
  list: "Look up the saved login",
  fill: "Fill the password from the vault",
};

// tool_call runs other tools (Hermes loads some only when asked): their titles.
function bridgedTitle(input: IRecord, context: IStepContext): string {
  const calls = Array.isArray(input.calls) ? input.calls : [input];
  return calls
    .map((call) =>
      isRecord(call)
        ? stepTitle(textOf(call.name), argumentsOf(call.arguments), context)
        : ""
    )
    .filter((title) => title !== "")
    .join("; ");
}

/** The title of the step that records check `number`'s verdict. */
export function checkStepTitle(number: number, question: string): string {
  return shorten(`Check ${number}: ${question}`, TITLE_LENGTH);
}

// A terminal command: its first line, or the (first) check whose verdict it records.
function terminalTitle(input: IRecord, context: IStepContext): string {
  const command = textOf(input.command);
  const [recorded] = recordedChecks(command, context.checks);
  return recorded === undefined
    ? `$ ${firstLine(command)}`
    : checkStepTitle(recorded.number, recorded.check.question);
}

// A step's title by the tool it calls (what the agent does, in words); any other tool: its name
// and input.
const STEP_TITLES: Record<
  string,
  (input: IRecord, context: IStepContext) => string
> = {
  browser_exec: browserTitle,
  terminal: terminalTitle,
  browser_vault: (input) =>
    VAULT_TITLES[textOf(input.action)] ?? `Vault: ${textOf(input.action)}`,
  vision_analyze: (input) =>
    `Look at ${path.basename(textOf(input.image_url))}: ${firstLine(
      textOf(input.question)
    )}`,
  tool_call: bridgedTitle,
  tool_search: (input) => `Look for a tool: ${listOf(input.queries)}`,
  tool_describe: (input) => `Read how to use ${listOf(input.names)}`,
  skill_view: (input) => `Read the skill ${textOf(input.name)}`,
  skills_list: () => "List the skills",
  todo: () => "Update its to-do list",
  read_file: (input) => `Read ${textOf(input.path)}`,
  write_file: (input) => `Write ${textOf(input.path)}`,
  search_files: (input) => `Search the files for ${textOf(input.pattern)}`,
};

function stepTitle(
  name: string,
  input: unknown,
  context: IStepContext
): string {
  const record = isRecord(input) ? input : {};
  const title = STEP_TITLES[name];
  return shorten(
    title === undefined
      ? `${name} ${JSON.stringify(record)}`
      : title(record, context),
    TITLE_LENGTH
  );
}

// By default a result Hermes marks as an error fails its step.
function toolOutcome(event: IRecord): IStepOutcome {
  return event.is_error === true
    ? {
        error: shorten(textOf(event.output), ERROR_LENGTH),
        note: null,
        verdicts: [],
      }
    : { error: null, note: null, verdicts: [] };
}

// The terminal's own result: {"output": …, "exit_code": …, "error": …}.
const COMMAND_RESULT = /^\{\s*"output"\s*:/;

function jsonRecordOf(text: string): IRecord | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// A command that ran and exited non-zero (an `ls` of a folder not made yet, a grep with no match)
// is output for the agent to read, not a failed step; the terminal saying it could not run it (its
// `error`) is one. A long output reaches the stream cut short, without its exit code.
function commandOutcome(event: IRecord): IStepOutcome {
  const output = textOf(event.output);
  if (event.is_error !== true || !COMMAND_RESULT.test(output)) {
    return toolOutcome(event);
  }
  const result = jsonRecordOf(output);
  if (typeof result?.error === "string" && result.error !== "") {
    return {
      error: shorten(result.error, ERROR_LENGTH),
      note: null,
      verdicts: [],
    };
  }
  return {
    error: null,
    note:
      typeof result?.exit_code === "number"
        ? `exit ${result.exit_code}`
        : "non-zero exit",
    verdicts: [],
  };
}

// A look at a screenshot: Hermes loads it into the agent's own context, and the agent records its
// checks' verdicts with terminal commands after it, so the look carries none.
function visionOutcome(event: IRecord): IStepOutcome {
  const outcome = toolOutcome(event);
  if (outcome.error !== null) {
    return outcome;
  }
  // Hermes may report a failed look in its JSON without marking the result an error.
  const result = jsonRecordOf(textOf(event.output));
  if (result?.success === false) {
    const reason = textOf(result.error) || "vision_analyze failed";
    return { error: shorten(reason, ERROR_LENGTH), note: null, verdicts: [] };
  }
  return outcome;
}

// A bridged call's arguments: an object, or (from some models) its JSON text.
function argumentsOf(value: unknown): IRecord {
  if (isRecord(value)) {
    return value;
  }
  return typeof value === "string" ? jsonRecordOf(value) ?? {} : {};
}

// The verdicts of the terminal commands a tool_call ran (as bridgedTitle reads its calls).
function bridgedVerdicts(
  input: IRecord,
  context: IStepContext
): IRecordedVerdict[] {
  const calls = Array.isArray(input.calls) ? input.calls : [input];
  return calls.flatMap((call) =>
    isRecord(call) && textOf(call.name) === "terminal"
      ? checkVerdicts(
          textOf(argumentsOf(call.arguments).command),
          context.checks
        )
      : []
  );
}

// Tools whose results end their steps a way of their own (the result, the tool's input and what
// the skill holds). A terminal command that records checks' verdicts carries them (read from the
// command it ran, not its output), run directly or through tool_call.
const TOOL_OUTCOMES: Record<
  string,
  (event: IRecord, input: IRecord, context: IStepContext) => IStepOutcome
> = {
  terminal: (event, input, context) => ({
    ...commandOutcome(event),
    verdicts: checkVerdicts(textOf(input.command), context.checks),
  }),
  tool_call: (event, input, context) => ({
    ...toolOutcome(event),
    verdicts: bridgedVerdicts(input, context),
  }),
  vision_analyze: (event) => visionOutcome(event),
};

interface IOpenCall {
  tool: string;
  input: IRecord;
  startedAt: number;
}

/** Turns `hermes chat --format stream-json` lines into steps and the chat's result. */
export class HermesStreamReader {
  private readonly context: IStepContext;
  private readonly listener: IHermesListener;
  private readonly openCalls = new Map<string, IOpenCall>();

  // What each kind of Hermes stream event does; others are only kept in the stream file.
  private readonly handlers: Record<
    string,
    (event: IRecord, result: IChatResult) => void
  > = {
    system: (event) => {
      this.listener.system(
        `${textOf(event.subtype)} on ${textOf(event.model)}`
      );
    },
    tool_use: (event) => {
      const callId = textOf(event.tool_call_id);
      this.openCalls.set(callId, {
        tool: textOf(event.name),
        input: isRecord(event.input) ? event.input : {},
        startedAt: Date.now(),
      });
      this.listener.toolStarted(
        callId,
        stepTitle(textOf(event.name), event.input, this.context)
      );
    },
    tool_result: (event) => {
      const callId = textOf(event.tool_call_id);
      const open = this.openCalls.get(callId);
      if (open === undefined) {
        return;
      }
      this.openCalls.delete(callId);
      const outcome = (TOOL_OUTCOMES[open.tool] ?? toolOutcome)(
        event,
        open.input,
        this.context
      );
      this.listener.toolEnded(
        callId,
        outcome,
        numberOf(event.duration_ms) || Date.now() - open.startedAt
      );
    },
    result: (event, result) => {
      result.sessionId = textOf(event.session_id) || null;
      result.exitCode =
        typeof event.exit_code === "number" ? event.exit_code : null;
      result.text = textOf(event.text);
      result.tokens = tokensOfResult(event.tokens);
      this.listener.answered(result);
    },
  };

  constructor(context: IStepContext, listener: IHermesListener) {
    this.context = context;
    this.listener = listener;
  }

  read(line: string, result: IChatResult): void {
    let event: unknown;
    try {
      event = JSON.parse(line);
    } catch {
      this.listener.unparsed(line);
      return;
    }
    if (!isRecord(event)) {
      return;
    }
    this.handlers[textOf(event.type)]?.(event, result);
  }

  /** The calls Hermes never answered (stopped in the middle); asked once, they are forgotten. */
  unanswered(): string[] {
    const callIds = [...this.openCalls.keys()];
    this.openCalls.clear();
    return callIds;
  }
}

/** `hermes chat`'s arguments: one query, quiet, stream-json, the model and its limits. */
export function chatArguments(input: {
  query: string;
  provider: string;
  model: string;
  baseUrl: string | null;
  maxTurns: number;
  toolsets: string[];
}): string[] {
  return [
    "chat",
    "-q",
    input.query,
    "-Q",
    "--format",
    "stream-json",
    "--provider",
    input.provider,
    "-m",
    input.model,
    ...(input.baseUrl === null ? [] : ["--base-url", input.baseUrl]),
    "--max-turns",
    String(input.maxTurns),
    "-t",
    input.toolsets.join(","),
    "--ignore-rules",
  ];
}

/** A running `hermes chat`: its result once it ends, and signals to its process group. */
export interface IHermesChat {
  done: Promise<IChatResult>;
  // Its process id, its process group's too (null: it did not start).
  pid: number | null;
  // SIGINT, as a Stop: Hermes ends the chat and still prints its result.
  interrupt(): void;
  // SIGTERM: ends it at once.
  kill(): void;
  // SIGKILL: for a Hermes that ignored kill().
  forceKill(): void;
}

/**
 * Runs `hermes chat` in a process group of its own (interrupt() and kill() signal the group): each
 * line it prints goes, through `blank`, into the stream file, and raw to the reader; its stderr,
 * blanked, to this process's.
 */
export function runHermesChat(
  options: {
    hermes: string;
    args: string[];
    env: NodeJS.ProcessEnv;
    cwd: string;
    streamFile: string;
    blank: (text: string) => string;
  },
  reader: HermesStreamReader
): IHermesChat {
  const result: IChatResult = {
    sessionId: null,
    exitCode: null,
    text: "",
    tokens: null,
  };
  const stream = fs.openSync(options.streamFile, "a");
  let streamOpen = true;
  const closeStream = (): void => {
    if (streamOpen) {
      streamOpen = false;
      fs.closeSync(stream);
    }
  };
  const child = spawn(options.hermes, options.args, {
    env: options.env,
    cwd: options.cwd,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  child.stderr.on("data", (chunk: Buffer) => {
    process.stderr.write(options.blank(chunk.toString("utf8")));
  });
  const lines = readline.createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    if (streamOpen) {
      fs.writeSync(stream, `${options.blank(line)}\n`);
    }
    reader.read(line, result);
  });
  const done = new Promise<IChatResult>((resolve, reject) => {
    child.on("error", (error) => {
      closeStream();
      reject(
        new Error(`hermes did not start (${options.hermes}): ${error.message}`)
      );
    });
    child.on("close", (code) => {
      closeStream();
      result.exitCode = result.exitCode ?? code;
      resolve(result);
    });
  });
  const signalGroup = (signal: NodeJS.Signals): void => {
    if (child.pid === undefined) {
      return;
    }
    try {
      process.kill(-child.pid, signal);
    } catch {
      // Already gone.
    }
  };
  return {
    done,
    pid: child.pid ?? null,
    interrupt: () => signalGroup("SIGINT"),
    kill: () => signalGroup("SIGTERM"),
    forceKill: () => signalGroup("SIGKILL"),
  };
}

/** One Hermes command that answers and ends (vault, sessions export, gateway stop). */
export function runHermesCommand(
  hermes: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  cwd: string,
  input: string | null
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(hermes, args, {
    env,
    cwd,
    input: input ?? "",
    encoding: "utf8",
    timeout: HERMES_COMMAND_MS,
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

/** Stops the Hermes home's gateway (env's HERMES_HOME): it ends a chat and closes its browser. */
export function stopGateway(
  hermes: string,
  env: NodeJS.ProcessEnv,
  cwd: string
): void {
  runHermesCommand(hermes, ["gateway", "stop", "--yes"], env, cwd, null);
}
