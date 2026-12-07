import assert from "node:assert/strict";
import { test } from "node:test";
import type { ISummaryStep, ISummaryTest } from "../types";
import { shortError, summarizeRun } from "./run-summary";

// What nemo_test answers of a run: the counts and each failure's YAML file:line, from the steps
// Playwright reports (the engine gives each YAML step its file and line).

const ROOT = "/work/project";
const PLAYWRIGHT_ERROR = [
  "Error: \u001b[2mexpect(\u001b[22m\u001b[31mlocator\u001b[39m\u001b[2m).\u001b[22mtoBeVisible\u001b[2m()\u001b[22m failed",
  "",
  "Locator: getByRole('heading', { name: 'Pricing' })",
  "Expected: visible",
  "Timeout: 15000ms",
  "",
  "Call log:",
  '  - Expect "toBeVisible" with timeout 15000ms',
].join("\n");

function step(
  title: string,
  file: string | null,
  line: number | null,
  error: string | null,
  steps: ISummaryStep[] = []
): ISummaryStep {
  return { title, file, line, error, steps };
}

function testOf(
  outcome: ISummaryTest["outcome"],
  steps: ISummaryStep[] = []
): ISummaryTest {
  return {
    project: "demo:smoke",
    file: "tests/pricing.test.yaml",
    suite: "Pricing",
    title: `a ${outcome} test`,
    outcome,
    error: outcome === "unexpected" ? PLAYWRIGHT_ERROR : null,
    steps,
  };
}

test("shortError: the message's lines up to the call log, on one line, no colours", () => {
  assert.equal(
    shortError(PLAYWRIGHT_ERROR),
    "expect(locator).toBeVisible() failed · Locator: getByRole('heading', { name: 'Pricing' }) · Expected: visible · Timeout: 15000ms"
  );
  assert.equal(shortError(""), "failed");
  assert.equal(shortError("x".repeat(1000)).length, 400);
});

test("summarizeRun: counts by outcome, and a failure's deepest YAML step with its file:line", () => {
  const summary = summarizeRun(
    [
      testOf("expected"),
      testOf("flaky"),
      testOf("skipped"),
      testOf("unexpected", [
        step("01 goto /pricing", `${ROOT}/tests/pricing.test.yaml`, 8, null),
        step(
          "02 open_menu_link",
          `${ROOT}/tests/pricing.test.yaml`,
          9,
          PLAYWRIGHT_ERROR,
          [
            step(
              "02.1 click menu",
              `${ROOT}/templates/menu.template.yaml`,
              4,
              PLAYWRIGHT_ERROR,
              [step("locator.click", "/engine/steps/actions.ts", 30, "boom")]
            ),
          ]
        ),
      ]),
    ],
    ["nemo.config.yaml: tiers: required"],
    ROOT
  );
  assert.deepEqual(summary.counts, {
    passed: 1,
    failed: 1,
    flaky: 1,
    skipped: 1,
  });
  assert.deepEqual(summary.failed, [
    {
      project: "demo:smoke",
      file: "tests/pricing.test.yaml",
      suite: "Pricing",
      title: "a unexpected test",
      location: "templates/menu.template.yaml:4",
      step: "02.1 click menu",
      error:
        "expect(locator).toBeVisible() failed · Locator: getByRole('heading', { name: 'Pricing' }) · Expected: visible · Timeout: 15000ms",
    },
  ]);
  assert.deepEqual(summary.errors, ["nemo.config.yaml: tiers: required"]);
});

test("summarizeRun: a failure with no failed step keeps the test's own error", () => {
  const summary = summarizeRun([testOf("unexpected")], [], ROOT);
  assert.equal(summary.failed[0]?.location, null);
  assert.equal(summary.failed[0]?.step, null);
  assert.match(summary.failed[0]?.error ?? "", /toBeVisible\(\) failed/);
});
