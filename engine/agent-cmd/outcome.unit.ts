import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_NOTE } from "../hermes/agent-note";
import type { IAgentNote, IAgentOutcome } from "../types";
import {
  AGENT_EXIT_CODES,
  agentOutcome,
  blankOutcome,
  NOTHING_FAILED,
  readAgentTest,
  spendText,
} from "./outcome";
import { formatAgentSummary } from "./summary";

// The run's outcome and exit code from Playwright's JSON report, with the agent notes the engine's
// agent step writes for what (fake) Hermes answered: PASS, FAIL, not_run, not finished, not sure.

const NOTE: IAgentNote = {
  skill: "qa-inline-step",
  origin: "repo",
  inline: true,
  version: null,
  outcome: "passed",
  reason: null,
  report:
    "The pricing page reads well.\nWARNING: the footer link is grey on grey\nRESULT: PASS",
  checks: [
    {
      question: "Is every price readable?",
      verdict: "pass",
      confidence: 0.9,
      reason: "all four prices are whole",
      image: "agent-1-01-check.png",
    },
  ],
  screenshots: ["agent-1-01-check.png"],
  model: "gpt-6-luna",
  usage: {
    inputTokens: 120_000,
    outputTokens: 3_000,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedUsd: 0.0135,
  },
};

// A JSON report with one test (nested as Playwright nests it) that ended `status` with `notes`.
function report(
  status: string,
  note: IAgentNote | null,
  reviews: string[] = [],
  error: string | null = null
): unknown {
  const annotations = [
    { type: "agent-step" },
    ...(note === null
      ? []
      : [{ type: AGENT_NOTE, description: JSON.stringify(note) }]),
    ...reviews.map((description) => ({ type: "ai review", description })),
  ];
  return {
    suites: [
      {
        specs: [],
        suites: [
          {
            specs: [
              {
                title: "check the pricing page",
                tests: [
                  {
                    status,
                    annotations,
                    results: [
                      {
                        errors:
                          error === null
                            ? []
                            : [{ message: `Error: ${error}\n    at goto` }],
                        annotations,
                        attachments: [
                          {
                            name: "agent-1-01-check.png",
                            contentType: "image/png",
                            path: "/r/a/01.png",
                          },
                          {
                            name: "agent-1-stream.ndjson",
                            contentType: "application/x-ndjson",
                            path: "/r/s",
                          },
                          {
                            name: "agent-1-SKILL.md",
                            contentType: "text/markdown",
                          },
                          {
                            name: "screenshot",
                            contentType: "image/png",
                            path: "/r/end.png",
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
}

function outcomeOf(json: unknown, budget = 0.5): IAgentOutcome {
  return agentOutcome(readAgentTest(json), budget);
}

test("PASS: nothing in fail_if happened; the warnings are notes, the checks listed, exit 0", () => {
  const outcome = outcomeOf(
    report("expected", NOTE, [
      "agent warning: the footer link is grey on grey",
      'agent check "Is the menu open?": no',
    ])
  );
  assert.equal(outcome.verdict, "pass");
  assert.equal(outcome.reason, NOTHING_FAILED);
  assert.equal(AGENT_EXIT_CODES[outcome.verdict], 0);
  assert.deepEqual(outcome.notes, [
    "agent warning: the footer link is grey on grey",
  ]);
  assert.equal(outcome.checks.length, 1);
  assert.equal(outcome.model, "gpt-6-luna");
  assert.equal(outcome.spendUsd, 0.0135);
  assert.deepEqual(outcome.screenshots, [
    { name: "01-check.png", file: "/r/a/01.png" },
  ]);
  // A check answered "no" is a finding, not a failure: only fail_if fails.
  const answeredNo = outcomeOf(
    report("expected", {
      ...NOTE,
      checks: [
        {
          ...NOTE.checks[0],
          verdict: "fail",
          question: "Is the menu open?",
          reason: "closed",
          confidence: 0.8,
          image: null,
        },
      ],
    })
  );
  assert.equal(answeredNo.verdict, "pass");
});

test("FAIL: the agent's RESULT: FAIL line is why, exit 1", () => {
  const outcome = outcomeOf(
    report(
      "unexpected",
      {
        ...NOTE,
        outcome: "failed",
        reason: "RESULT: FAIL — a price is cut off on the Pro plan",
      },
      [],
      "RESULT: FAIL — a price is cut off on the Pro plan"
    )
  );
  assert.equal(outcome.verdict, "fail");
  assert.equal(
    outcome.reason,
    "RESULT: FAIL — a price is cut off on the Pro plan"
  );
  assert.equal(AGENT_EXIT_CODES[outcome.verdict], 1);
});

test("FAIL: the agent passed, then the test's error check failed", () => {
  const outcome = outcomeOf(
    report(
      "unexpected",
      NOTE,
      [],
      "Errors during the test: the page shows 'Something went wrong'"
    )
  );
  assert.equal(outcome.verdict, "fail");
  assert.match(
    outcome.reason,
    /^the agent passed, but the test failed: the page shows/
  );
});

test("not run, not finished, Hermes stopped: exit 3 with the reason, never a silent pass", () => {
  const notRun = outcomeOf(
    report(
      "expected",
      {
        ...NOTE,
        outcome: "not_run",
        reason: "QA_AI_OPENAI_KEY is not set",
        checks: [],
        usage: null,
        model: null,
      },
      ["agent qa-inline-step did not run: QA_AI_OPENAI_KEY is not set"]
    )
  );
  assert.equal(notRun.verdict, "review");
  assert.equal(
    notRun.reason,
    "the agent did not run: QA_AI_OPENAI_KEY is not set"
  );
  assert.equal(AGENT_EXIT_CODES[notRun.verdict], 3);
  assert.equal(notRun.spendUsd, null);

  const timedOut = outcomeOf(
    report("unexpected", {
      ...NOTE,
      outcome: "timedout",
      reason: "the agent did not finish within 900 s",
    })
  );
  assert.equal(timedOut.verdict, "review");
  assert.equal(
    timedOut.reason,
    "the agent did not finish: the agent did not finish within 900 s"
  );

  const crashed = outcomeOf(
    report("unexpected", {
      ...NOTE,
      outcome: "failed",
      reason: "The agent ended without a RESULT: PASS or RESULT: FAIL line",
    })
  );
  assert.equal(crashed.verdict, "review");
  assert.match(
    crashed.reason,
    /^the agent did not finish: The agent ended without a RESULT/
  );
});

test("not sure of a check, or over the budget: exit 3", () => {
  const unsure = outcomeOf(
    report("expected", {
      ...NOTE,
      checks: [
        {
          ...NOTE.checks[0],
          verdict: "unsure",
          question: "Is every price readable?",
          reason: "blurry",
          confidence: 0.4,
          image: null,
        },
        {
          question: "Is the menu open?",
          verdict: null,
          confidence: null,
          reason: "no verdict recorded",
          image: null,
        },
      ],
    })
  );
  assert.equal(unsure.verdict, "review");
  assert.equal(unsure.reason, "the agent was not sure of 2 checks");

  const over = outcomeOf(report("expected", NOTE), 0.01);
  assert.equal(over.verdict, "review");
  assert.equal(
    over.reason,
    "the agent spent about $0.01, over the budget of $0.01: its PASS is not taken"
  );
});

test("the start page failing before the agent: exit 2; no test at all: exit 2", () => {
  const start = outcomeOf(
    report(
      "unexpected",
      null,
      [],
      "page.goto: net::ERR_NAME_NOT_RESOLVED at https://nowhere.invalid/"
    )
  );
  assert.equal(start.verdict, "error");
  assert.equal(
    start.reason,
    "the start page failed: page.goto: net::ERR_NAME_NOT_RESOLVED at https://nowhere.invalid/"
  );
  assert.equal(AGENT_EXIT_CODES[start.verdict], 2);
  assert.equal(outcomeOf(null).verdict, "error");
  assert.equal(outcomeOf({ suites: [] }).verdict, "error");
  assert.equal(outcomeOf(report("expected", null)).verdict, "review");
});

test("the key is blanked out of everything the outcome says", () => {
  const key = "sk-live-0123456789";
  const outcome = blankOutcome(
    outcomeOf(
      report(
        "unexpected",
        {
          ...NOTE,
          outcome: "failed",
          reason: `RESULT: FAIL — the page shows ${key}`,
          report: `I saw ${key}`,
          checks: [
            {
              ...NOTE.checks[0],
              verdict: "pass",
              question: "Q?",
              reason: `has ${key}`,
              confidence: 1,
              image: null,
            },
          ],
        },
        [`agent warning: ${key}`]
      )
    ),
    [key, ""]
  );
  assert.doesNotMatch(JSON.stringify(outcome), /sk-live/);
  assert.match(outcome.reason, /•••/);
});

test("the summary: the verdict and why, the checks, the notes, the spend, the files", () => {
  const outcome = outcomeOf(
    report("expected", NOTE, ["agent warning: the footer link is grey on grey"])
  );
  assert.deepEqual(
    formatAgentSummary(outcome, {
      screenshots: [
        "nemo-agent-report/01-check.png",
        "nemo-agent-report/02-menu.png",
      ],
      report: "agent.html",
    }),
    [
      "",
      "PASS: nothing in fail_if happened",
      "",
      "Checks:",
      "  ✓ Is every price readable? — all four prices are whole",
      "",
      "Notes:",
      "  - agent warning: the footer link is grey on grey",
      "",
      "Spent about $0.01 on gpt-6-luna.",
      "Screenshots: nemo-agent-report/01-check.png\n             nemo-agent-report/02-menu.png",
      "Report: agent.html",
    ]
  );
  assert.equal(spendText(0.001), "under $0.01");
  assert.equal(spendText(0.126), "about $0.13");
});

test("an agent that did not finish: the summary quotes what it said (a refused key, say)", () => {
  const outcome = outcomeOf(
    report("unexpected", {
      ...NOTE,
      outcome: "failed",
      reason: "Hermes ended with exit code 1 (its log has why)",
      report:
        "custom rejected your API key, so the model can't be reached.\n\nProvider said: HTTP 401",
      checks: [],
      usage: null,
    })
  );
  assert.equal(outcome.verdict, "review");
  const lines = formatAgentSummary(outcome, { screenshots: [], report: null });
  assert.deepEqual(lines.slice(0, 7), [
    "",
    "NOT SURE: the agent did not finish: Hermes ended with exit code 1 (its log has why)",
    "",
    "The agent said:",
    "  custom rejected your API key, so the model can't be reached.",
    "  ",
    "  Provider said: HTTP 401",
  ]);
  // A PASS or a FAIL says why in its own line: the report is not repeated.
  assert.ok(
    !formatAgentSummary(outcomeOf(report("expected", NOTE)), {
      screenshots: [],
      report: null,
    }).includes("The agent said:")
  );
});
