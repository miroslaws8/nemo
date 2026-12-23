import type { IChatResult } from "./stream.mts";
import { ERROR_LENGTH, shorten } from "./text.mts";

// How a skill's run ends: its answer's RESULT line, unless it was stopped or something failed.

export const RESULT_LINE = /RESULT:\s*(PASS|FAIL)\b[^\n]*/;

export type IEnding = "passed" | "failed" | "interrupted" | "timedout";

/** The model turns a chat took (null: not known) and the most it may take. */
export interface ITurns {
  used: number | null;
  max: number;
}

// At its last turn Hermes asks the agent for a summary without tools and exits 1: the summary may
// say RESULT: PASS though the agent never got to the end.
function ranOutOfTurns(chat: IChatResult, turns: ITurns): boolean {
  return chat.exitCode === 1 && turns.used !== null && turns.used >= turns.max;
}

/** The run's ending; why it failed goes into `errors`. */
export function endingOf(
  chat: IChatResult,
  stopReason: "interrupted" | "timedout" | null,
  errors: string[],
  turns: ITurns
): IEnding {
  if (stopReason !== null) {
    return stopReason;
  }
  if (errors.length > 0) {
    return "failed";
  }
  if (ranOutOfTurns(chat, turns)) {
    errors.push(
      `Out of turns: the agent used all ${turns.max} and did not finish, so its report covers only what it got to`
    );
    return "failed";
  }
  const verdict = RESULT_LINE.exec(chat.text);
  if (chat.exitCode !== 0) {
    errors.push(
      `Hermes ended with exit code ${chat.exitCode ?? "?"} (its log has why)`
    );
    return "failed";
  }
  if (verdict === null) {
    errors.push("The agent ended without a RESULT: PASS or RESULT: FAIL line");
    return "failed";
  }
  if (verdict[1] === "FAIL") {
    errors.push(shorten(verdict[0], ERROR_LENGTH));
    return "failed";
  }
  return "passed";
}
