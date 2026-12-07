import fs from "node:fs";
import path from "node:path";
import { checksOfSkill } from "../hermes/check-verdict.mts";
import type { ISkillCheck } from "../hermes/check-verdict.mts";
import { HermesStreamReader } from "../hermes/stream.mts";
import type { IChatResult, IHermesListener } from "../hermes/stream.mts";
import type { IAgentStepLine } from "../types";
import { stepErrorText, stepFailedLine } from "./display";

// The steps the agent takes, as the console shows them: Hermes's stream (stream.ndjson, which the
// agent step writes into its folder under reports/agent-steps, keys blanked) read by the engine's
// own HermesStreamReader. `nemo agent` follows the file while the test runs (a line per step on the
// terminal) and reads it whole for the report.

/** Where the agent steps of a project run without a run folder keep their files. */
export function agentStepsFolder(root: string): string {
  return path.join(root, "reports", "agent-steps");
}

function emptyResult(): IChatResult {
  return { sessionId: null, exitCode: null, text: "", tokens: null };
}

function quietListener(overrides: Partial<IHermesListener>): IHermesListener {
  return {
    toolStarted: () => undefined,
    toolEnded: () => undefined,
    system: () => undefined,
    answered: () => undefined,
    unparsed: () => undefined,
    ...overrides,
  };
}

const unchanged = (text: string): string => text;

/**
 * The steps of a whole stream, in order: each title, and why it failed when it did (in words,
 * through `display`: the machine's paths short).
 */
export function agentStepsOf(
  lines: readonly string[],
  checks: ISkillCheck[],
  display: (text: string) => string = unchanged
): IAgentStepLine[] {
  const steps = new Map<string, IAgentStepLine>();
  const reader = new HermesStreamReader(
    { checks },
    quietListener({
      toolStarted: (callId, title) => {
        steps.set(callId, {
          title: display(title),
          error: null,
          retried: false,
        });
      },
      toolEnded: (callId, outcome) => {
        const step = steps.get(callId);
        if (step !== undefined && outcome.error !== null) {
          step.error = display(stepErrorText(outcome.error));
        }
      },
    })
  );
  const result = emptyResult();
  for (const line of lines) {
    if (line.trim() !== "") {
      reader.read(line, result);
    }
  }
  const ordered = [...steps.values()];
  return ordered.map((step, index) => ({
    ...step,
    retried:
      step.error !== null &&
      ordered.slice(index + 1).some((later) => later.title === step.title),
  }));
}

const DIM = "\u001b[2m";
const UNDIM = "\u001b[22m";

/** A failed step's note under its line on the terminal; dim where the terminal shows it so. */
export function progressErrorLine(error: string, dim: boolean): string {
  const line = `        ${stepFailedLine(error, false)}`;
  return dim ? `${DIM}${line}${UNDIM}` : line;
}

/** A step's line on the terminal: the time since the agent started, and its title. */
export function progressLine(elapsedMs: number, title: string): string {
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(seconds / 60);
  return `  ${minutes}:${String(seconds % 60).padStart(2, "0")}  ${title}`;
}

/** The step folder of the run's agent step (the first one), or null before it is made. */
export function agentStepDir(root: string): string | null {
  const folder = agentStepsFolder(root);
  try {
    const [first] = fs
      .readdirSync(folder, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    return first === undefined ? null : path.join(folder, first);
  } catch {
    return null;
  }
}

/** The checks of the SKILL.md the agent step placed in its folder ([] before it is there). */
export function stepChecks(stepDir: string): ISkillCheck[] {
  const skills = path.join(stepDir, "skill");
  try {
    for (const name of fs.readdirSync(skills)) {
      const file = path.join(skills, name, "SKILL.md");
      if (fs.existsSync(file)) {
        return checksOfSkill(fs.readFileSync(file, "utf8"));
      }
    }
  } catch {
    return [];
  }
  return [];
}

/** The stream's lines; [] when there is none. */
export function streamLines(stepDir: string): string[] {
  try {
    return fs
      .readFileSync(path.join(stepDir, "stream.ndjson"), "utf8")
      .split("\n");
  } catch {
    return [];
  }
}

const POLL_MS = 500;

/**
 * Follows the agent step's stream while the test runs: each step's title, once, as it starts.
 * The engine writes the file (in the Playwright worker); this reads what it has so far.
 */
export class AgentProgress {
  private timer: NodeJS.Timeout | null = null;
  private offset = 0;
  private partial = "";
  private startedAt: number | null = null;
  private reader: HermesStreamReader | null = null;
  private readonly result = emptyResult();

  constructor(
    private readonly root: string,
    private readonly print: (line: string) => void,
    // The machine's paths short (display.ts), and whether the terminal dims a failed step's note.
    private readonly display: (text: string) => string = unchanged,
    private readonly dim: boolean = false
  ) {}

  start(): void {
    this.timer = setInterval(() => this.poll(), POLL_MS);
  }

  stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.poll();
  }

  private poll(): void {
    const stepDir = agentStepDir(this.root);
    if (stepDir === null) {
      return;
    }
    const file = path.join(stepDir, "stream.ndjson");
    let text: string;
    try {
      const size = fs.statSync(file).size;
      if (size <= this.offset) {
        return;
      }
      const handle = fs.openSync(file, "r");
      try {
        const buffer = Buffer.alloc(size - this.offset);
        fs.readSync(handle, buffer, 0, buffer.length, this.offset);
        this.offset = size;
        text = buffer.toString("utf8");
      } finally {
        fs.closeSync(handle);
      }
    } catch {
      return;
    }
    const reader = this.readerFor(stepDir);
    const lines = `${this.partial}${text}`.split("\n");
    this.partial = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim() !== "") {
        reader.read(line, this.result);
      }
    }
  }

  private readerFor(stepDir: string): HermesStreamReader {
    if (this.reader === null) {
      this.startedAt = Date.now();
      this.reader = new HermesStreamReader(
        { checks: stepChecks(stepDir) },
        quietListener({
          toolStarted: (_callId, title) => {
            this.print(
              progressLine(
                Date.now() - (this.startedAt ?? 0),
                this.display(title)
              )
            );
          },
          toolEnded: (_callId, outcome) => {
            if (outcome.error !== null) {
              this.print(
                progressErrorLine(
                  this.display(stepErrorText(outcome.error)),
                  this.dim
                )
              );
            }
          },
        })
      );
    }
    return this.reader;
  }
}
