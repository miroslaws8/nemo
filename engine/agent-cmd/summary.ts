import type { IAgentOutcome, IAgentVerdict, IStepAi } from "../types";
import { spendText } from "./outcome";

// What `nemo agent` prints once the agent is done: PASS or FAIL and why, each check's verdict, the
// agent's other findings as notes, the spend, and where the screenshots and the report are.

/** The verdict's word on the terminal and in the report. */
export const VERDICT_WORDS: Record<IAgentVerdict, string> = {
  pass: "PASS",
  fail: "FAIL",
  error: "COULD NOT RUN",
  review: "NOT SURE",
};

const CHECK_MARKS: Record<NonNullable<IStepAi["verdict"]> | "none", string> = {
  pass: "✓",
  fail: "✗",
  unsure: "?",
  none: "?",
};

/** A check's verdict as one line: its mark, the question and the agent's reason. */
export function checkLine(check: IStepAi): string {
  const mark = CHECK_MARKS[check.verdict ?? "none"];
  const reason =
    check.reason === null || check.reason === "" ? "" : ` — ${check.reason}`;
  return `${mark} ${check.question}${reason}`;
}

/** The summary's lines. */
export function formatAgentSummary(
  outcome: IAgentOutcome,
  where: { screenshots: string[]; report: string | null }
): string[] {
  const lines = ["", `${VERDICT_WORDS[outcome.verdict]}: ${outcome.reason}`];
  if (outcome.checks.length > 0) {
    lines.push(
      "",
      "Checks:",
      ...outcome.checks.map((check) => `  ${checkLine(check)}`)
    );
  }
  if (outcome.notes.length > 0) {
    lines.push("", "Notes:", ...outcome.notes.map((note) => `  - ${note}`));
  }
  lines.push("");
  if (outcome.spendUsd !== null) {
    lines.push(
      `Spent ${spendText(outcome.spendUsd)}${
        outcome.model === null ? "" : ` on ${outcome.model}`
      }.`
    );
  }
  if (where.screenshots.length > 0) {
    lines.push(`Screenshots: ${where.screenshots.join("\n             ")}`);
  }
  if (where.report !== null) {
    lines.push(`Report: ${where.report}`);
  }
  return lines;
}
