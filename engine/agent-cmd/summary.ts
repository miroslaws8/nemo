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

// When the agent gave no verdict (it did not finish), what it said is the best clue why: an API key
// the provider refused, a page it could not reach. Hermes's own log goes with the temporary project.
const SAYS_WHY: Record<IAgentVerdict, boolean> = {
  pass: false,
  fail: false,
  error: false,
  review: true,
};
const SAID_LENGTH = 600;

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
  const said = outcome.report?.trim() ?? "";
  if (SAYS_WHY[outcome.verdict] && said !== "") {
    const shortened =
      said.length > SAID_LENGTH ? `${said.slice(0, SAID_LENGTH - 1)}…` : said;
    lines.push(
      "",
      "The agent said:",
      ...shortened.split("\n").map((line) => `  ${line}`)
    );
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
