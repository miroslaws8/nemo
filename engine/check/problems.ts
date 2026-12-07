import type { ICheckProblem, ICheckProblemKind } from "../types";

// A failed page's message split into what went wrong, each with its kind. The error check throws
// one message listing everything it recorded ("Errors during the test: a; b; c"); every other
// failure (a page that scrolls sideways, a page that does not load) is one problem.

/** What kind of thing went wrong, as `nemo check --json` names it. */
export const CHECK_PROBLEM_KINDS = [
  // A 4xx/5xx answer of the site's own origin (`404 GET /logo.png`).
  "request",
  // An error in the page's console.
  "console",
  // An uncaught exception in the page.
  "exception",
  // An error page or an error message on the page.
  "error-page",
  // The page left the site (a redirect to a login page or another origin).
  "left-site",
  // The page is wider than the window, so it scrolls sideways (phone).
  "layout",
  // The page was not checked (its run ended before it).
  "not-run",
  // Anything else: the page did not load, timed out…
  "other",
] as const;

const ANSI_CODES = /\u001b\[[0-9;]*m/g;
const ERRORS_PREFIX = "Errors during the test: ";
const MESSAGE_LENGTH = 300;

// The kinds, by how the engine words what it records (error-monitor.ts, steps/assertions.ts,
// steps/layout.ts); the first that matches names it, else `other`.
const KIND_PATTERNS: readonly [RegExp, ICheckProblemKind][] = [
  [/^\d{3} [A-Z]+ /, "request"],
  [/^console error: /, "console"],
  [/^page error: /, "exception"],
  [/^redirected to the .* error page$|^the page shows "/, "error-page"],
  [/^left the app for /, "left-site"],
  [/wider than the window/, "layout"],
];

/** The kind of one problem, from its words. */
export function problemKind(message: string): ICheckProblemKind {
  return (
    KIND_PATTERNS.find(([pattern]) => pattern.test(message))?.[1] ?? "other"
  );
}

function shortened(text: string): string {
  return text.length > MESSAGE_LENGTH
    ? `${text.slice(0, MESSAGE_LENGTH - 1)}…`
    : text;
}

/** A failed test's message as the problems it names: the first line, the error check's list split. */
export function splitProblems(message: string): ICheckProblem[] {
  const line = (
    message
      .replace(ANSI_CODES, "")
      .split("\n")
      .map((text) => text.trim())
      .find((text) => text !== "") ?? "failed"
  ).replace(/^Error: /, "");
  const messages = line.startsWith(ERRORS_PREFIX)
    ? line
        .slice(ERRORS_PREFIX.length)
        .split("; ")
        .map((text) => text.trim())
        .filter((text) => text !== "")
    : [line];
  return messages.map((text) => ({
    kind: problemKind(text),
    message: shortened(text),
  }));
}

/** The problem of a page that was not checked. */
export const NOT_RUN_PROBLEM: ICheckProblem = {
  kind: "not-run",
  message: "not run",
};
