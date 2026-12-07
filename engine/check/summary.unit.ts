import assert from "node:assert/strict";
import { test } from "node:test";
import type { ICheckSite } from "../types";
import { formatSummary, plainProblem, readCheckResults } from "./summary";

const SITE: ICheckSite = {
  baseUrl: "https://example.com",
  pages: ["/", "/pricing", "/blog"],
  offSite: [{ path: "/app", target: "https://app.example.com" }],
};

// The shape of Playwright's JSON report: a file's suite, the describe inside it, the specs.
const REPORT = {
  config: {},
  suites: [
    {
      title: "yaml.spec.js",
      specs: [],
      suites: [
        {
          title: "Pages on a phone",
          specs: [
            {
              title: "/",
              tests: [{ status: "expected", results: [{ errors: [] }] }],
            },
            {
              title: "/pricing",
              tests: [
                {
                  status: "unexpected",
                  results: [
                    {
                      errors: [
                        {
                          message:
                            "Error: \u001b[31mThe page is 24px wider than the window (412px), so it scrolls sideways.\u001b[39m\n\n  at step 2",
                        },
                      ],
                      attachments: [
                        {
                          name: "trace",
                          contentType: "application/zip",
                          path: "/tmp/run/artifacts/pricing/trace.zip",
                        },
                        {
                          name: "screenshot",
                          contentType: "image/png",
                          path: "/tmp/run/artifacts/pricing/test-finished-1.png",
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
};

test("each page's outcome comes from the report; a page it does not have was not run", () => {
  assert.deepEqual(readCheckResults("phone", SITE.pages, REPORT), [
    {
      device: "phone",
      path: "/",
      outcome: "passed",
      problem: null,
      problems: [],
      screenshot: null,
    },
    {
      device: "phone",
      path: "/pricing",
      outcome: "failed",
      problem:
        "The page is 24px wider than the window (412px), so it scrolls sideways.",
      problems: [
        {
          kind: "layout",
          message:
            "The page is 24px wider than the window (412px), so it scrolls sideways.",
        },
      ],
      screenshot: "/tmp/run/artifacts/pricing/test-finished-1.png",
    },
    {
      device: "phone",
      path: "/blog",
      outcome: "not-run",
      problem: "not run",
      problems: [{ kind: "not-run", message: "not run" }],
      screenshot: null,
    },
  ]);
  assert.deepEqual(
    readCheckResults("desktop", ["/"], null).map((result) => result.outcome),
    ["not-run"]
  );
});

test("the error check's list becomes its first problem and a count", () => {
  assert.equal(
    plainProblem(
      "Errors during the test: 404 GET /missing.css; console error: x is undefined; 500 GET /api/a"
    ),
    "404 GET /missing.css (+2 more)"
  );
  assert.equal(plainProblem(`Error: ${"long ".repeat(60)}`).length, 160);
});

test("the summary: a line per page and device, the off-site pages, the counts and the reports", () => {
  const results = [
    ...readCheckResults("desktop", SITE.pages, { suites: [] }).map(
      (result) => ({
        ...result,
        outcome: "passed" as const,
        problem: null,
        problems: [],
      })
    ),
    ...readCheckResults("phone", SITE.pages, REPORT),
  ];
  const text = formatSummary(SITE, results, [
    "npx nemo-qa report --dir a",
    "npx nemo-qa report --dir b",
  ]).join("\n");
  assert.match(text, /^ {2}✓ desktop {2}\/$/m);
  assert.match(text, /^ {2}✗ phone {4}\/pricing {2}The page is 24px wider/m);
  assert.match(text, /^ {2}✗ phone {4}\/blog {5}not run$/m);
  assert.match(text, /\/app → https:\/\/app\.example\.com/);
  assert.match(text, /^2 problems: 4 of 6 checks passed \(3 pages\)\.$/m);
  assert.match(
    text,
    /^Report: npx nemo-qa report --dir a\n {8}npx nemo-qa report --dir b$/m
  );
  assert.match(
    formatSummary({ ...SITE, offSite: [] }, results.slice(0, 3), []).join("\n"),
    /^No problems: 3 checks passed \(3 pages\)\.$/m
  );
});
