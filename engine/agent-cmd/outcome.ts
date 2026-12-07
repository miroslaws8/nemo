import { z } from "zod";
import { plainProblem } from "../check/summary";
import { AGENT_NOTE, agentNoteSchema } from "../hermes/agent-note";
import { RESULT_LINE } from "../hermes/verdict.mts";
import type {
  IAgentNote,
  IAgentOutcome,
  IAgentScreenshot,
  IAgentVerdict,
  IStepAi,
} from "../types";

// What `nemo agent` makes of its run: the test's outcome in Playwright's JSON report
// (reports/results.json) and the `agent` note its agent step left there. Never a silent pass: an
// agent that did not run, did not finish, was not sure of a check or spent more than the budget is
// `review` (exit 3); only a RESULT: FAIL, or the test failing after the agent passed, is a FAIL.

/** The exit code of each verdict. */
export const AGENT_EXIT_CODES: Record<IAgentVerdict, number> = {
  pass: 0,
  fail: 1,
  error: 2,
  review: 3,
};

/** What a PASS says. */
export const NOTHING_FAILED = "nothing in fail_if happened";

const AI_REVIEW = "ai review";
// The engine's note for a check not answered yes (engine/inline-agent.ts inlineReviews): the
// summary lists the checks themselves.
const CHECK_REVIEW = /^agent check "/;
const AGENT_SCREENSHOT = /^agent-\d+-(.+\.png)$/;
const PASSED_STATUSES = new Set(["expected", "flaky"]);

const annotationSchema = z.object({
  type: z.string(),
  description: z.string().optional(),
});

const resultSchema = z.object({
  errors: z.array(z.object({ message: z.string().optional() })).default([]),
  attachments: z
    .array(
      z.object({
        name: z.string(),
        contentType: z.string(),
        path: z.string().optional(),
      })
    )
    .default([]),
  annotations: z.array(annotationSchema).default([]),
});

const testSchema = z.object({
  status: z.string(),
  annotations: z.array(annotationSchema).default([]),
  results: z.array(resultSchema).default([]),
});

type IReportTest = z.infer<typeof testSchema>;

interface IReportSuite {
  specs: { tests: IReportTest[] }[];
  suites: IReportSuite[];
}

const suiteSchema: z.ZodType<IReportSuite> = z.lazy(() =>
  z.object({
    specs: z.array(z.object({ tests: z.array(testSchema) })).default([]),
    suites: z.array(suiteSchema).default([]),
  })
);

const reportSchema = z.object({ suites: z.array(suiteSchema) });

/** What nemo agent reads of its test: how it ended, its first error, its annotations and attachments. */
export interface IAgentTestRun {
  passed: boolean;
  skipped: boolean;
  problem: string | null;
  annotations: { type: string; description: string }[];
  screenshots: IAgentScreenshot[];
}

function testsOf(suite: IReportSuite): IReportTest[] {
  return [
    ...suite.specs.flatMap((spec) => spec.tests),
    ...suite.suites.flatMap(testsOf),
  ];
}

/** The run's one test in Playwright's JSON report; null when there is none (it did not run). */
export function readAgentTest(json: unknown): IAgentTestRun | null {
  const parsed = reportSchema.safeParse(json);
  if (!parsed.success) {
    return null;
  }
  const [test] = parsed.data.suites.flatMap(testsOf);
  if (test === undefined) {
    return null;
  }
  const results = test.results;
  const last = results[results.length - 1];
  const message = results
    .flatMap((result) => result.errors)
    .map((error) => error.message ?? "")
    .find((text) => text.trim() !== "");
  // Playwright keeps a test's annotations on the test and (since 1.52) on each result too.
  const seen = new Set<string>();
  const annotations = [
    ...test.annotations,
    ...results.flatMap((result) => result.annotations),
  ].flatMap((annotation) => {
    const description = annotation.description ?? "";
    const key = `${annotation.type}\n${description}`;
    if (seen.has(key)) {
      return [];
    }
    seen.add(key);
    return [{ type: annotation.type, description }];
  });
  return {
    passed: PASSED_STATUSES.has(test.status),
    skipped: test.status === "skipped",
    problem: message === undefined ? null : plainProblem(message),
    annotations,
    screenshots: (last?.attachments ?? []).flatMap((attachment) => {
      const name = AGENT_SCREENSHOT.exec(attachment.name)?.[1];
      return name === undefined ||
        attachment.contentType !== "image/png" ||
        attachment.path === undefined
        ? []
        : [{ name, file: attachment.path }];
    }),
  };
}

function agentNoteOf(test: IAgentTestRun): IAgentNote | null {
  const found = test.annotations.find(
    (annotation) => annotation.type === AGENT_NOTE
  );
  if (found === undefined) {
    return null;
  }
  try {
    const parsed = agentNoteSchema.safeParse(JSON.parse(found.description));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function notesOf(test: IAgentTestRun): string[] {
  return test.annotations
    .filter(
      (annotation) =>
        annotation.type === AI_REVIEW &&
        !CHECK_REVIEW.test(annotation.description)
    )
    .map((annotation) => annotation.description);
}

function unsure(checks: IStepAi[]): IStepAi[] {
  return checks.filter(
    (check) => check.verdict === null || check.verdict === "unsure"
  );
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** The money in words: "about $0.03", "under $0.01". */
export function spendText(usd: number): string {
  return usd < 0.005 ? "under $0.01" : `about $${usd.toFixed(2)}`;
}

type IVerdictOf = (input: {
  note: IAgentNote;
  test: IAgentTestRun;
  budgetUsd: number;
}) => { verdict: IAgentVerdict; reason: string };

// How each ending of the agent step reads.
const NOTE_VERDICTS: Record<IAgentNote["outcome"], IVerdictOf> = {
  not_run: ({ note }) => ({
    verdict: "review",
    reason: `the agent did not run: ${note.reason ?? "no reason given"}`,
  }),
  timedout: ({ note }) => ({
    verdict: "review",
    reason: `the agent did not finish: ${note.reason ?? "out of time"}`,
  }),
  // RESULT: FAIL is the agent's verdict; anything else (Hermes stopped, no RESULT line) is none.
  failed: ({ note }) => {
    const reason = note.reason ?? "";
    const verdict = RESULT_LINE.exec(reason);
    return verdict !== null && verdict[1] === "FAIL"
      ? { verdict: "fail", reason }
      : {
          verdict: "review",
          reason: `the agent did not finish: ${reason || "no reason given"}`,
        };
  },
  passed: ({ note, test, budgetUsd }) => {
    if (!test.passed) {
      return {
        verdict: "fail",
        reason: `the agent passed, but the test failed: ${
          test.problem ?? "no error given"
        }`,
      };
    }
    const spent = note.usage?.estimatedUsd ?? 0;
    if (spent > budgetUsd) {
      return {
        verdict: "review",
        reason: `the agent spent ${spendText(
          spent
        )}, over the budget of $${budgetUsd.toFixed(2)}: its PASS is not taken`,
      };
    }
    const doubtful = unsure(note.checks);
    if (doubtful.length > 0) {
      return {
        verdict: "review",
        reason: `the agent was not sure of ${plural(doubtful.length, "check")}`,
      };
    }
    return { verdict: "pass", reason: NOTHING_FAILED };
  },
};

/** The run's outcome from its test (null: no test ran). */
export function agentOutcome(
  test: IAgentTestRun | null,
  budgetUsd: number
): IAgentOutcome {
  const empty = {
    checks: [],
    notes: [],
    report: null,
    model: null,
    spendUsd: null,
    screenshots: [],
  };
  if (test === null) {
    return {
      ...empty,
      verdict: "error",
      reason: "the test did not run (Playwright says why above)",
    };
  }
  const note = agentNoteOf(test);
  if (note === null) {
    // The agent never started: what came before it (the start page) failed.
    return test.passed || test.skipped
      ? { ...empty, verdict: "review", reason: "the agent step did not run" }
      : {
          ...empty,
          verdict: "error",
          reason: `the start page failed: ${test.problem ?? "no error given"}`,
          notes: notesOf(test),
        };
  }
  return {
    ...NOTE_VERDICTS[note.outcome]({ note, test, budgetUsd }),
    checks: note.checks,
    notes: notesOf(test),
    report: note.report,
    model: note.model,
    spendUsd: note.usage?.estimatedUsd ?? null,
    screenshots: test.screenshots,
  };
}

function blankText(text: string, secrets: readonly string[]): string {
  return secrets.reduce(
    (blanked, secret) => blanked.replaceAll(secret, "•••"),
    text
  );
}

/** The outcome with `change` applied to every text it says (the agent's and the engine's words). */
export function mapOutcomeText(
  outcome: IAgentOutcome,
  change: (text: string) => string
): IAgentOutcome {
  const changeOrNull = (text: string | null): string | null =>
    text === null ? null : change(text);
  return {
    ...outcome,
    reason: change(outcome.reason),
    checks: outcome.checks.map((check) => ({
      ...check,
      question: change(check.question),
      reason: changeOrNull(check.reason),
    })),
    notes: outcome.notes.map(change),
    report: changeOrNull(outcome.report),
  };
}

/** The outcome with every secret blanked out of its words (the step blanks them too). */
export function blankOutcome(
  outcome: IAgentOutcome,
  secrets: readonly string[]
): IAgentOutcome {
  const kept = secrets.filter((secret) => secret !== "");
  return mapOutcomeText(outcome, (text) => blankText(text, kept));
}
