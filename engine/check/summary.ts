import { z } from "zod";
import type {
  ICheckDevice,
  ICheckResult,
  ICheckSite,
  IJsonReportSpec,
  IJsonReportSuite,
} from "../types";
import { NOT_RUN_PROBLEM, splitProblems } from "./problems";

// What `nemo check` prints once the runs are done: a line per page and device (✓, or ✗ with the
// first problem in plain words), the counts and where the reports are. The outcomes come from
// each run's Playwright JSON report (reports/results.json).

const PROBLEM_LENGTH = 160;
const ANSI_CODES = /\u001b\[[0-9;]*m/g;
const ERRORS_PREFIX = "Errors during the test: ";
const PASSED_STATUSES = new Set(["expected", "flaky"]);

const specSchema: z.ZodType<IJsonReportSpec> = z.object({
  title: z.string(),
  tests: z.array(
    z.object({
      status: z.string(),
      results: z.array(
        z.object({
          errors: z
            .array(z.object({ message: z.string().optional() }))
            .default([]),
          attachments: z
            .array(
              z.object({
                name: z.string(),
                contentType: z.string(),
                path: z.string().optional(),
              })
            )
            .default([]),
        })
      ),
    })
  ),
});

const suiteSchema: z.ZodType<IJsonReportSuite> = z.lazy(() =>
  z.object({
    specs: z.array(specSchema).default([]),
    suites: z.array(suiteSchema).default([]),
  })
);

const reportSchema = z.object({ suites: z.array(suiteSchema) });

/** A test failure's message as one short line a person reads: the first problem only. */
export function plainProblem(message: string): string {
  const line =
    message
      .replace(ANSI_CODES, "")
      .split("\n")
      .map((text) => text.trim())
      .find((text) => text !== "") ?? "failed";
  let problem = line.replace(/^Error: /, "");
  if (problem.startsWith(ERRORS_PREFIX)) {
    const [first, ...more] = problem.slice(ERRORS_PREFIX.length).split("; ");
    problem = `${first ?? ""}${
      more.length === 0 ? "" : ` (+${more.length} more)`
    }`;
  }
  return problem.length > PROBLEM_LENGTH
    ? `${problem.slice(0, PROBLEM_LENGTH - 1)}…`
    : problem;
}

function specsOf(suite: IJsonReportSuite): IJsonReportSpec[] {
  return [...suite.specs, ...suite.suites.flatMap(specsOf)];
}

// The screenshot Playwright took as the test ended (`screenshot: "on"`, or a failure's).
function screenshotOf(spec: IJsonReportSpec | undefined): string | null {
  const attachment = spec?.tests[0]?.results
    .flatMap((result) => result.attachments)
    .find(
      (candidate) =>
        candidate.name === "screenshot" &&
        candidate.contentType === "image/png" &&
        candidate.path !== undefined
    );
  return attachment?.path ?? null;
}

function resultOf(
  device: ICheckDevice,
  pathname: string,
  spec: IJsonReportSpec | undefined
): ICheckResult {
  return {
    ...outcomeOf(device, pathname, spec),
    screenshot: screenshotOf(spec),
  };
}

function outcomeOf(
  device: ICheckDevice,
  pathname: string,
  spec: IJsonReportSpec | undefined
): Omit<ICheckResult, "screenshot"> {
  const test = spec?.tests[0];
  if (test === undefined || test.status === "skipped") {
    return {
      device,
      path: pathname,
      outcome: "not-run",
      problem: NOT_RUN_PROBLEM.message,
      problems: [NOT_RUN_PROBLEM],
    };
  }
  if (PASSED_STATUSES.has(test.status)) {
    return {
      device,
      path: pathname,
      outcome: "passed",
      problem: null,
      problems: [],
    };
  }
  const message = test.results
    .flatMap((result) => result.errors)
    .map((error) => error.message ?? "")
    .find((text) => text.trim() !== "");
  return {
    device,
    path: pathname,
    outcome: "failed",
    problem: plainProblem(message ?? "failed"),
    problems: splitProblems(message ?? "failed"),
  };
}

/**
 * Each page's outcome on `device` from a run's JSON report (its parsed JSON); a page the report
 * does not have was not run. A test is named by its page's path.
 */
export function readCheckResults(
  device: ICheckDevice,
  pages: readonly string[],
  report: unknown
): ICheckResult[] {
  const parsed = reportSchema.safeParse(report);
  const specs = parsed.success ? parsed.data.suites.flatMap(specsOf) : [];
  return pages.map((pathname) =>
    resultOf(
      device,
      pathname,
      specs.find((spec) => spec.title === pathname)
    )
  );
}

const MARKS: Record<ICheckResult["outcome"], string> = {
  passed: "✓",
  failed: "✗",
  "not-run": "✗",
};

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** The summary's lines. `reports` are the commands that open each device's report. */
export function formatSummary(
  site: ICheckSite,
  results: readonly ICheckResult[],
  reports: readonly string[]
): string[] {
  const deviceWidth = Math.max(
    ...results.map((result) => result.device.length)
  );
  const pathWidth = Math.max(...results.map((result) => result.path.length));
  const problems = results.filter((result) => result.outcome !== "passed");
  return [
    "",
    `nemo check: ${site.baseUrl}`,
    ...results.map((result) =>
      [
        `  ${MARKS[result.outcome]} ${result.device.padEnd(deviceWidth)}  ${
          result.problem === null ? result.path : result.path.padEnd(pathWidth)
        }`,
        result.problem === null ? "" : `  ${result.problem}`,
      ].join("")
    ),
    ...(site.offSite.length === 0
      ? []
      : [
          "",
          "  Not checked (they redirect to another site):",
          ...site.offSite.map((page) => `    ${page.path} → ${page.target}`),
        ]),
    "",
    problems.length === 0
      ? `No problems: ${plural(results.length, "check")} passed (${plural(
          site.pages.length,
          "page"
        )}).`
      : `${plural(problems.length, "problem")}: ${
          results.length - problems.length
        } of ${plural(results.length, "check")} passed (${plural(
          site.pages.length,
          "page"
        )}).`,
    ...reports.map((command, index) =>
      index === 0 ? `Report: ${command}` : `        ${command}`
    ),
  ];
}
