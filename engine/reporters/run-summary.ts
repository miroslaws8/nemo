import path from "node:path";
import { z } from "zod";
import type { IRunSummary, ISummaryStep, ISummaryTest } from "../types";

// What a run of the tests comes to, for a reader that is not a person at a terminal (nemo mcp's
// nemo_test): the counts, and each failed test with the YAML file:line of the step that failed and
// its error, shortened. The summary reporter (summary-reporter.ts, E2E_SUMMARY_JSON) writes it.

const YAML_FILE = /\.ya?ml$/;
const ANSI_CODES = /\u001b\[[0-9;]*m/g;
const ERROR_LENGTH = 400;
// Playwright's call log and the code frame follow the message: noise for the reader.
const ERROR_TAIL = /^(Call log:|\s*at |\s*\d+ \|)/;

/** An error's message on one line: its lines up to the call log, joined, at most ERROR_LENGTH long. */
export function shortError(message: string): string {
  const lines: string[] = [];
  for (const line of message.replace(ANSI_CODES, "").split("\n")) {
    if (ERROR_TAIL.test(line)) {
      break;
    }
    const text = line.trim().replace(/^Error: /, "");
    if (text !== "") {
      lines.push(text);
    }
  }
  const joined = lines.join(" · ") || "failed";
  return joined.length > ERROR_LENGTH
    ? `${joined.slice(0, ERROR_LENGTH - 1)}…`
    : joined;
}

export const runSummarySchema = z.strictObject({
  counts: z.strictObject({
    passed: z.number().int().min(0),
    failed: z.number().int().min(0),
    flaky: z.number().int().min(0),
    skipped: z.number().int().min(0),
  }),
  failed: z.array(
    z.strictObject({
      project: z.string(),
      // The test's YAML file (tests/…), its suite and title.
      file: z.string().nullable(),
      suite: z.string(),
      title: z.string(),
      // file:line of the YAML step that failed (a template's, when it failed inside one).
      location: z.string().nullable(),
      step: z.string().nullable(),
      error: z.string(),
    })
  ),
  // Errors outside the tests (a config that does not load, a global setup that failed).
  errors: z.array(z.string()),
});

// The deepest failed step, preferring one that points at a YAML line (the engine's steps do).
function failedStep(steps: readonly ISummaryStep[]): ISummaryStep | null {
  let found: ISummaryStep | null = null;
  let foundInYaml = false;
  const visit = (list: readonly ISummaryStep[]): void => {
    for (const step of list) {
      if (step.error === null) {
        continue;
      }
      const inYaml = step.file !== null && YAML_FILE.test(step.file);
      if (found === null || inYaml || !foundInYaml) {
        found = step;
        foundInYaml = inYaml;
      }
      visit(step.steps);
    }
  };
  visit(steps);
  return found;
}

function locationText(step: ISummaryStep | null, root: string): string | null {
  if (step === null || step.file === null || step.line === null) {
    return null;
  }
  return `${path.relative(root, step.file) || step.file}:${step.line}`;
}

/** The summary of a run's tests (their last results), with paths relative to the project. */
export function summarizeRun(
  tests: readonly ISummaryTest[],
  errors: readonly string[],
  root: string
): IRunSummary {
  const count = (outcome: ISummaryTest["outcome"]): number =>
    tests.filter((test) => test.outcome === outcome).length;
  return runSummarySchema.parse({
    counts: {
      passed: count("expected"),
      failed: count("unexpected"),
      flaky: count("flaky"),
      skipped: count("skipped"),
    },
    failed: tests
      .filter((test) => test.outcome === "unexpected")
      .map((test) => {
        const step = failedStep(test.steps);
        return {
          project: test.project,
          file: test.file,
          suite: test.suite,
          title: test.title,
          location: locationText(step, root),
          step: step?.title ?? null,
          error: shortError(step?.error ?? test.error ?? "failed"),
        };
      }),
    errors: errors.map(shortError),
  });
}
