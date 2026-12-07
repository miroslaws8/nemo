import assert from "node:assert/strict";
import { test } from "node:test";
import type { ICheckReportContext, ICheckResult, ICheckSite } from "../types";
import { CHECK_COMMENT_MARKER, checkMarkdown, codeSpan } from "./markdown";
import { checkReport, failedCheckReport, parseCheckReport } from "./report";

const CONTEXT: ICheckReportContext = {
  version: "0.3.0",
  url: "https://preview.example.com",
  devices: ["desktop", "phone"],
  phoneDevice: "Pixel 7",
  reportUrl: "https://github.com/acme/site/actions/runs/7",
};

const SITE: ICheckSite = {
  baseUrl: "https://preview.example.com",
  pages: ["/", "/blog", "/pricing"],
  offSite: [{ path: "/app", target: "https://app.example.com" }],
};

function passed(device: ICheckResult["device"], path: string): ICheckResult {
  return {
    device,
    path,
    outcome: "passed",
    problem: null,
    problems: [],
    screenshot: null,
  };
}

const RESULTS: ICheckResult[] = [
  passed("desktop", "/"),
  {
    device: "desktop",
    path: "/blog",
    outcome: "failed",
    screenshot: null,
    problem: "404 GET /hero.webp (+1 more)",
    problems: [
      { kind: "request", message: "404 GET /hero.webp" },
      { kind: "console", message: "console error: `x` is undefined @here" },
    ],
  },
  passed("desktop", "/pricing"),
  passed("phone", "/"),
  passed("phone", "/blog"),
  {
    device: "phone",
    path: "/pricing",
    outcome: "failed",
    screenshot: null,
    problem: "The page is 96px wider than the window (412px).",
    problems: [
      {
        kind: "layout",
        message: "The page is 96px wider than the window (412px).",
      },
    ],
  },
];

const REPORT_DIRS = ["nemo-check-report/desktop", "nemo-check-report/phone"];

test("the JSON report: a row per page and device, what was skipped, the counts", () => {
  const report = checkReport(CONTEXT, SITE, RESULTS, REPORT_DIRS);
  assert.equal(report.ok, false);
  assert.equal(report.error, null);
  assert.deepEqual(report.counts, {
    pages: 3,
    checks: 6,
    passed: 4,
    problems: 2,
  });
  assert.deepEqual(report.pages[1], {
    path: "/blog",
    device: "desktop",
    ok: false,
    problems: RESULTS[1]?.problems,
  });
  assert.deepEqual(report.skipped, [
    { path: "/app", reason: "redirects to https://app.example.com" },
  ]);
  assert.deepEqual(report.reportDirs, REPORT_DIRS);
  // What is written reads back through the same schema; anything else is refused.
  assert.deepEqual(parseCheckReport(JSON.stringify(report)), report);
  assert.throws(() =>
    parseCheckReport(JSON.stringify({ ...report, counts: { pages: -1 } }))
  );
  assert.equal(
    checkReport(
      CONTEXT,
      SITE,
      RESULTS.filter((result) => result.outcome === "passed"),
      []
    ).ok,
    true
  );
});

test("a check that could not run still writes a report, with why", () => {
  const report = failedCheckReport(
    CONTEXT,
    "https://preview.example.com/ does not load: net::ERR_NAME_NOT_RESOLVED"
  );
  assert.equal(report.ok, false);
  assert.deepEqual(report.pages, []);
  const markdown = checkMarkdown(report);
  assert.match(markdown, /^### ❌ nemo check could not run$/m);
  assert.match(markdown, /`https:\/\/preview\.example\.com\/ does not load/);
});

test("the comment with problems: heading, table, what is wrong, skipped, counts, footer", () => {
  const markdown = checkMarkdown(
    checkReport(CONTEXT, SITE, RESULTS, REPORT_DIRS)
  );
  assert.equal(
    markdown,
    [
      CHECK_COMMENT_MARKER,
      "### ❌ nemo check: 2 problems",
      "",
      "https://preview.example.com · 3 pages on desktop and a phone (Pixel 7)",
      "",
      "| Page | Desktop | Phone (Pixel 7) |",
      "| --- | :---: | :---: |",
      "| `/` | ✅ | ✅ |",
      "| `/blog` | ❌ | ✅ |",
      "| `/pricing` | ✅ | ❌ |",
      "",
      "**What is wrong**",
      "",
      "- `/blog` on desktop:",
      "  - `404 GET /hero.webp`",
      "  - `console error: 'x' is undefined @here`",
      "- `/pricing` on a phone (Pixel 7): `The page is 96px wider than the window (412px).`",
      "",
      "Not checked: `/app` (redirects to https://app.example.com).",
      "",
      "4 of 6 checks passed · [HTML reports](https://github.com/acme/site/actions/runs/7)",
      "",
      "<sub>Checked by [nemo](https://github.com/miroslaws8/nemo) · `npx nemo-qa check https://preview.example.com`</sub>",
      "",
    ].join("\n")
  );
});

test("the comment with no problems keeps the table folded", () => {
  const markdown = checkMarkdown(
    checkReport(
      { ...CONTEXT, devices: ["phone"], reportUrl: null },
      { ...SITE, offSite: [] },
      RESULTS.filter((result) => result.device === "phone").map((result) =>
        passed(result.device, result.path)
      ),
      []
    )
  );
  assert.match(
    markdown,
    /^<!-- nemo-check -->\n### ✅ nemo check: no problems$/m
  );
  assert.match(
    markdown,
    /<summary>https:\/\/preview\.example\.com · 3 pages on a phone \(Pixel 7\)<\/summary>/
  );
  assert.match(markdown, /^\| Page \| Phone \(Pixel 7\) \|$/m);
  assert.match(markdown, /^3 of 3 checks passed\.$/m);
  assert.doesNotMatch(markdown, /What is wrong|Not checked/);
});

test("long lists are cut: 20 failed rows, 5 problems each", () => {
  const pages = Array.from({ length: 25 }, (_, index) => `/p${index}`);
  const problems = Array.from({ length: 8 }, (_, index) => ({
    kind: "request" as const,
    message: `404 GET /a${index}`,
  }));
  const markdown = checkMarkdown(
    checkReport(
      { ...CONTEXT, devices: ["desktop"] },
      { ...SITE, pages, offSite: [] },
      pages.map((path) => ({
        device: "desktop" as const,
        path,
        outcome: "failed" as const,
        screenshot: null,
        problem: "x",
        problems,
      })),
      []
    )
  );
  assert.match(markdown, /^### ❌ nemo check: 25 problems$/m);
  assert.equal(markdown.match(/ on desktop:$/gm)?.length, 20);
  assert.match(markdown, /^ {2}- and 3 more$/m);
  assert.match(markdown, /^- and 5 more: see the report$/m);
});

test("what a site says stays one inline code span", () => {
  assert.equal(codeSpan("a `b`\n| c"), "`a 'b' | c`");
  assert.equal(codeSpan("   "), "` `");
});
