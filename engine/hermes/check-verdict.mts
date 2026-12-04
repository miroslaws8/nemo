import type { IStepAi } from "./stream.mts";

// A skill's checks and the verdicts the agent records for them (docs/guide.md → Writing a skill → checks).
// renderSkill writes the checks into the SKILL.md as a numbered list under `## Checks`
// (`1. On `01-home.png`: <question>`), and the agent records each answer with one terminal command,
// `echo "VERDICT <n> · yes|no|unsure · <confidence> · <why>"` (engine/skill-schema.ts →
// CHECK_RECORD_FORMAT). Plain node runs it (stream.mts, agent-run.mts): it imports types only.

export interface ISkillCheck {
  // The screenshot's file name, e.g. 01-home.png.
  screenshot: string;
  question: string;
}

const CHECKS_HEADING = /^## Checks\s*$/;
const NEXT_HEADING = /^#{1,2}\s/;
const CHECK_ITEM = /^\d+\.\s+On `([^`]+)`:\s*(.*)$/;
const CONTINUATION = /^\s+\S/;

// One segment of the command: `echo` of one line, in double, single or no quotes. In double quotes
// a backslash escapes the next character (`\"Book a demo\"`).
const VERDICT_COMMAND =
  /^echo\s+(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([^"'\n;&|<>]+?))\s*;?$/;
const ESCAPED = /\\(.)/g;
// The line: the check's number, the verdict, then the rest (confidence and why).
const VERDICT_LINE =
  /^VERDICT\s+(\d+)\s*(?:·|\||—|:|\s-\s)?\s*(yes|no|unsure)\b([\s\S]*)$/i;
const SEPARATOR = /\s*(?:·|\||—|\s-\s)\s*/;
const LEADING_SEPARATOR = /^\s*(?:·|\||—|-)\s*/;

const VERDICTS: Record<string, IStepAi["verdict"]> = {
  yes: "pass",
  no: "fail",
  unsure: "unsure",
};

/** The checks of a SKILL.md: the numbered list of its `## Checks` section, in order. */
export function checksOfSkill(skillMd: string): ISkillCheck[] {
  const lines = skillMd.split(/\r?\n/);
  // The template's section comes after a skill's own sections: the last one of the name.
  const start = lines.findLastIndex((line) => CHECKS_HEADING.test(line));
  if (start === -1) {
    return [];
  }
  const checks: ISkillCheck[] = [];
  let current: ISkillCheck | null = null;
  for (const line of lines.slice(start + 1)) {
    if (NEXT_HEADING.test(line)) {
      break;
    }
    const item = CHECK_ITEM.exec(line);
    if (item !== null) {
      current = { screenshot: item[1] ?? "", question: (item[2] ?? "").trim() };
      checks.push(current);
      continue;
    }
    // A long question goes on, indented, on the next lines; other text ends it.
    if (current !== null && CONTINUATION.test(line)) {
      current.question = `${current.question} ${line.trim()}`;
    } else if (line.trim() !== "") {
      current = null;
    }
  }
  return checks;
}

// `0.9` or `90%` as 0.9, kept between 0 and 1; null when it is no number.
function confidenceOf(text: string): number | null {
  const match = /^(\d+(?:\.\d+)?)\s*(%?)$/.exec(text.trim());
  if (match === null) {
    return null;
  }
  const value = Number(match[1]) / (match[2] === "%" ? 100 : 1);
  return Math.min(1, Math.max(0, value));
}

// What follows the verdict: the confidence, then why (split once, so why keeps its own dashes);
// without a confidence it is all why.
function confidenceAndReason(rest: string): {
  confidence: number | null;
  reason: string | null;
} {
  const text = rest.replace(LEADING_SEPARATOR, "").trim();
  const separator = SEPARATOR.exec(text);
  const first = separator === null ? text : text.slice(0, separator.index);
  const confidence = confidenceOf(first);
  if (confidence === null) {
    return { confidence: null, reason: text === "" ? null : text };
  }
  const reason =
    separator === null
      ? ""
      : text.slice(separator.index + separator[0].length).trim();
  return { confidence, reason: reason === "" ? null : reason };
}

/** A verdict a command records, with the number of its check (from 1). */
export interface IRecordedVerdict {
  number: number;
  ai: IStepAi;
}

interface IRecorded {
  number: number;
  check: ISkillCheck;
  // What follows the check's number: the verdict, the confidence and why.
  verdict: IStepAi["verdict"];
  rest: string;
}

// Where a segment ends: `&&`, `;` or a new line outside quotes. A backslash outside single quotes
// escapes the next character; inside double quotes it stays (VERDICT_COMMAND reads it). A backslash
// before a new line joins the lines.
const SEGMENT_ENDS = ["&&", ";", "\n"];

/** A command's parts as the shell runs them one after another (`a && b`, `a; b`, one a line). */
function segmentsOf(command: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let index = 0; index < command.length; index += 1) {
    const character = command[index] ?? "";
    if (character === "\\" && quote !== "'") {
      // A backslash at a line's end continues the line, as the shell reads it: both go.
      if (command[index + 1] !== "\n") {
        current += command.slice(index, index + 2);
      }
      index += 1;
      continue;
    }
    if (quote !== null) {
      quote = character === quote ? null : quote;
      current += character;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      current += character;
      continue;
    }
    const end = SEGMENT_ENDS.find((mark) => command.startsWith(mark, index));
    if (end !== undefined) {
      segments.push(current);
      current = "";
      index += end.length - 1;
      continue;
    }
    current += character;
  }
  segments.push(current);
  return segments
    .map((segment) => segment.trim())
    .filter((segment) => segment !== "");
}

// The check one segment records a verdict for, and that verdict; null when it records none (not
// an `echo` of a VERDICT line, or a number no check has).
function recordOf(segment: string, checks: ISkillCheck[]): IRecorded | null {
  const echoed = VERDICT_COMMAND.exec(segment);
  const echoedLine =
    echoed?.[1]?.replace(ESCAPED, "$1") ?? echoed?.[2] ?? echoed?.[3] ?? "";
  const line = VERDICT_LINE.exec(echoedLine.trim());
  if (line === null) {
    return null;
  }
  const number = Number(line[1]);
  const check = checks[number - 1];
  if (check === undefined) {
    return null;
  }
  return {
    number,
    check,
    verdict: VERDICTS[(line[2] ?? "").toLowerCase()] ?? null,
    rest: line[3] ?? "",
  };
}

// Every verdict a terminal command records: each of its echoes of a VERDICT line, in order (the
// agent may chain them with `&&` or `;`, or write one a line).
function recordsOf(command: string, checks: ISkillCheck[]): IRecorded[] {
  return segmentsOf(command).flatMap((segment) => {
    const recorded = recordOf(segment, checks);
    return recorded === null ? [] : [recorded];
  });
}

/** The checks a terminal command records verdicts for (each with its number from 1), in order. */
export function recordedChecks(
  command: string,
  checks: ISkillCheck[]
): { number: number; check: ISkillCheck }[] {
  return recordsOf(command, checks).map(({ number, check }) => ({
    number,
    check,
  }));
}

/** Every verdict a terminal command records for the checks, in order; none when it records none. */
export function checkVerdicts(
  command: string,
  checks: ISkillCheck[]
): IRecordedVerdict[] {
  return recordsOf(command, checks).map((recorded) => ({
    number: recorded.number,
    ai: {
      question: recorded.check.question,
      image: recorded.check.screenshot,
      verdict: recorded.verdict,
      ...confidenceAndReason(recorded.rest),
    },
  }));
}
