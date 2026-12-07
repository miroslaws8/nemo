import type { ICheckDevice, ICheckProblem, ICheckReport } from "../types";

// `nemo check --markdown <file>`: the outcome as a pull request's comment (the GitHub Action posts
// it). Short: a heading, a table of pages and devices, what is wrong in plain words, the counts,
// where the reports are, and one line saying what checked it. What a site says (console errors,
// paths) goes into code spans, without backticks or line breaks, so it can never become markup or
// mention anyone.

/** Marks nemo check's comment, so the next run updates it instead of adding another. */
export const CHECK_COMMENT_MARKER = "<!-- nemo-check -->";

const NEMO_LINK = "[nemo](https://github.com/miroslaws8/nemo)";
// At most this many failed page-and-device rows are listed, each with at most this many problems.
const LISTED_FAILURES = 20;
const LISTED_PROBLEMS = 5;

const DEVICE_COLUMNS: Record<ICheckDevice, (phoneDevice: string) => string> = {
  desktop: () => "Desktop",
  phone: (phoneDevice) => `Phone (${phoneDevice})`,
};

const DEVICE_PLACES: Record<ICheckDevice, (phoneDevice: string) => string> = {
  desktop: () => "on desktop",
  phone: (phoneDevice) => `on a phone (${phoneDevice})`,
};

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** Text a site controls as an inline code span: one line, no backticks. */
export function codeSpan(text: string): string {
  const flat = text.replace(/`/g, "'").replace(/\s+/g, " ").trim();
  return `\`${flat === "" ? " " : flat}\``;
}

// A code span inside a table cell: a pipe would end the cell.
function cellCode(text: string): string {
  return codeSpan(text).replace(/\|/g, "\\|");
}

function footer(report: ICheckReport): string {
  return `<sub>Checked by ${NEMO_LINK} · ${codeSpan(
    `npx nemo-qa check ${report.url}`
  )}</sub>`;
}

function devicesText(report: ICheckReport): string {
  return report.devices
    .map((device) =>
      DEVICE_PLACES[device](report.phoneDevice).replace(/^on /, "")
    )
    .join(" and ");
}

function table(report: ICheckReport): string[] {
  const paths = [...new Set(report.pages.map((page) => page.path))];
  const header = `| Page | ${report.devices
    .map((device) => DEVICE_COLUMNS[device](report.phoneDevice))
    .join(" | ")} |`;
  const rule = `| --- | ${report.devices.map(() => ":---:").join(" | ")} |`;
  const rows = paths.map((pathname) => {
    const cells = report.devices.map((device) => {
      const page = report.pages.find(
        (candidate) =>
          candidate.path === pathname && candidate.device === device
      );
      return page === undefined ? "–" : page.ok ? "✅" : "❌";
    });
    return `| ${cellCode(pathname)} | ${cells.join(" | ")} |`;
  });
  return [header, rule, ...rows];
}

function problemLines(problems: readonly ICheckProblem[]): string[] {
  const listed = problems
    .slice(0, LISTED_PROBLEMS)
    .map((problem) => `  - ${codeSpan(problem.message)}`);
  const more = problems.length - LISTED_PROBLEMS;
  return more > 0 ? [...listed, `  - and ${more} more`] : listed;
}

function wrongList(report: ICheckReport): string[] {
  const failed = report.pages.filter((page) => !page.ok);
  const lines = failed.slice(0, LISTED_FAILURES).flatMap((page) => {
    const where = `${codeSpan(page.path)} ${DEVICE_PLACES[page.device](
      report.phoneDevice
    )}`;
    const [only, ...others] = page.problems;
    return only !== undefined && others.length === 0
      ? [`- ${where}: ${codeSpan(only.message)}`]
      : [`- ${where}:`, ...problemLines(page.problems)];
  });
  const more = failed.length - LISTED_FAILURES;
  return [
    "**What is wrong**",
    "",
    ...lines,
    ...(more > 0 ? [`- and ${more} more: see the report`] : []),
  ];
}

function skippedLines(report: ICheckReport): string[] {
  if (report.skipped.length === 0) {
    return [];
  }
  return [
    "",
    `Not checked: ${report.skipped
      .map((page) => `${codeSpan(page.path)} (${page.reason})`)
      .join(", ")}.`,
  ];
}

function countsLine(report: ICheckReport): string {
  const counted = `${report.counts.passed} of ${plural(
    report.counts.checks,
    "check"
  )} passed`;
  return report.reportUrl === null
    ? `${counted}.`
    : `${counted} · [HTML reports](${report.reportUrl})`;
}

function ranMarkdown(report: ICheckReport): string[] {
  const scope = `${report.baseUrl ?? report.url} · ${plural(
    report.counts.pages,
    "page"
  )} on ${devicesText(report)}`;
  if (report.ok) {
    return [
      "### ✅ nemo check: no problems",
      "",
      "<details>",
      `<summary>${scope}</summary>`,
      "",
      ...table(report),
      "",
      "</details>",
      ...skippedLines(report),
      "",
      countsLine(report),
    ];
  }
  return [
    `### ❌ nemo check: ${plural(report.counts.problems, "problem")}`,
    "",
    scope,
    "",
    ...table(report),
    "",
    ...wrongList(report),
    ...skippedLines(report),
    "",
    countsLine(report),
  ];
}

function failedMarkdown(report: ICheckReport, error: string): string[] {
  return ["### ❌ nemo check could not run", "", codeSpan(error)];
}

/** The comment's Markdown for a check's report. */
export function checkMarkdown(report: ICheckReport): string {
  const body =
    report.error === null
      ? ranMarkdown(report)
      : failedMarkdown(report, report.error);
  return [CHECK_COMMENT_MARKER, ...body, "", footer(report), ""].join("\n");
}
