import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { liveEventSchema } from "../../../engine/reporters/live-events.ts";
import { fingerprintOf, issueProposals } from "../../shared/failures.ts";
import { emptyRunState, reduceRun } from "../../shared/reducer.ts";
import { runRecordSchema } from "../../shared/api.ts";
import type { IRunRecord, IRunState, IStepAi } from "../../shared/types.ts";

interface ITestPlan {
  testId: string;
  failure: string | null;
  looks?: IStepAi[];
}

// A run state made the way the console makes it: the reducer fed live events (the shapes of
// engine/reporters/live-events.ts, checked by its schema).
function stateOf(plans: ITestPlan[]): IRunState {
  const bodies: Record<string, unknown>[] = [
    {
      type: "run.begin",
      runId: "r1",
      env: "staging",
      profile: "smoke",
      workers: 1,
      tests: plans.map((plan) => ({
        testId: plan.testId,
        project: "chromium",
        spec: "engine/yaml.spec.ts",
        file: `tests/${plan.testId}.test.yaml`,
        suite: "Suite",
        title: `Test ${plan.testId}`,
        tags: [],
      })),
    },
  ];
  for (const plan of plans) {
    const attempt = { testId: plan.testId, retry: 0 };
    bodies.push({ type: "test.begin", ...attempt, lane: 0 });
    (plan.looks ?? []).forEach((look, index) => {
      const stepId = `${plan.testId}-step-${index}`;
      bodies.push(
        {
          type: "step.begin",
          ...attempt,
          stepId,
          parentId: null,
          title: `Look ${index}`,
          kind: "other",
          yaml: null,
        },
        { type: "step.end", ...attempt, stepId, ms: 5, error: null, ai: look }
      );
    });
    const failed = plan.failure !== null;
    bodies.push({
      type: "test.end",
      ...attempt,
      status: failed ? "failed" : "passed",
      outcome: failed ? "unexpected" : "expected",
      ms: 10,
      errors: failed ? [{ message: plan.failure, yaml: null }] : [],
      annotations: [],
      attachments: [],
    });
  }
  return bodies
    .map((body, seq) =>
      liveEventSchema.parse({ ...body, seq, ts: "2026-12-01T10:00:00.000Z" })
    )
    .reduce(reduceRun, emptyRunState());
}

function recordOf(skill: string | null): IRunRecord {
  return runRecordSchema.parse({
    id: "r1",
    env: "staging",
    profile: "smoke",
    kind: "run",
    parentId: null,
    selection: { label: "all", testIds: [], grep: "" },
    skipNeeds: false,
    status: "failed",
    createdAt: "2026-12-01T10:00:00.000Z",
    startedAt: null,
    endedAt: null,
    pid: null,
    processStart: null,
    exitCode: null,
    stopRequestedAt: null,
    summary: null,
    agent: skill === null ? null : { skill, model: "m" },
  });
}

function look(verdict: IStepAi["verdict"], question: string): IStepAi {
  return {
    question,
    verdict,
    confidence: 0.9,
    reason: verdict === "fail" ? `${question} is wrong` : null,
    image: "01-home.png",
  };
}

const TEST_RUN = recordOf(null);

describe("issueProposals", () => {
  it("groups two tests failing the same way under one proposal", () => {
    const state = stateOf([
      { testId: "a", failure: "Timeout 5000ms exceeded" },
      { testId: "b", failure: "Timeout 30000ms exceeded" },
    ]);
    const proposals = issueProposals(TEST_RUN, state);
    assert.equal(proposals.length, 1);
    assert.equal(proposals[0]?.kind, "test");
    assert.equal(proposals[0]?.group?.tests.length, 2);
    assert.equal(proposals[0]?.title, "Test a");
    assert.equal(proposals[0]?.problem, "Timeout 5000ms exceeded");
  });

  it("fingerprint does not depend on which tests failed", () => {
    const cause = "Timeout 5000ms exceeded";
    const runs: ITestPlan[][] = [
      [
        { testId: "a", failure: cause },
        { testId: "b", failure: null },
      ],
      [
        { testId: "a", failure: null },
        { testId: "b", failure: cause },
      ],
      [
        { testId: "a", failure: cause },
        { testId: "b", failure: cause },
      ],
    ];
    const fingerprints = runs.map(
      (plans) => issueProposals(TEST_RUN, stateOf(plans))[0]?.fingerprint
    );
    assert.ok(fingerprints[0]);
    assert.equal(new Set(fingerprints).size, 1);
  });

  it("fingerprint looks like qa- and twelve hex", () => {
    const state = stateOf([{ testId: "a", failure: "boom" }]);
    assert.match(
      issueProposals(TEST_RUN, state)[0]?.fingerprint ?? "",
      /^qa-[0-9a-f]{12}$/
    );
  });

  it("one proposal per failed look of an agent check", () => {
    const state = stateOf([
      {
        testId: "a",
        failure: "check failed",
        looks: [
          look("fail", "Is the logo visible?"),
          look("unsure", "Is the menu open?"),
          look("fail", "Is the footer there?"),
        ],
      },
    ]);
    const proposals = issueProposals(recordOf("qa-landing"), state);
    assert.equal(proposals.length, 2);
    assert.ok(proposals.every((proposal) => proposal.kind === "agent-look"));
    assert.notEqual(proposals[0]?.fingerprint, proposals[1]?.fingerprint);
    assert.equal(proposals[0]?.title, "qa-landing: Is the logo visible?");
    assert.equal(proposals[0]?.stepId, "a-step-0");
  });

  it("a failed agent check without a failed look proposes the check", () => {
    const state = stateOf([
      {
        testId: "a",
        failure: "check failed",
        looks: [look("unsure", "Is the menu open?")],
      },
    ]);
    const proposals = issueProposals(recordOf("qa-landing"), state);
    assert.equal(proposals.length, 1);
    assert.equal(proposals[0]?.kind, "agent-check");
    assert.equal(proposals[0]?.group?.tests.length, 1);
  });

  it("a passed run proposes nothing", () => {
    const state = stateOf([{ testId: "a", failure: null }]);
    assert.deepEqual(issueProposals(TEST_RUN, state), []);
    assert.deepEqual(issueProposals(recordOf("qa-landing"), state), []);
  });
});

describe("issueProposals, once and pinned", () => {
  it("one proposal per fingerprint", () => {
    const sameLook = [look("fail", "Is the logo visible?")];
    const state = stateOf([
      { testId: "a", failure: "check failed", looks: sameLook },
      { testId: "b", failure: "check failed", looks: sameLook },
    ]);
    const proposals = issueProposals(recordOf("qa-landing"), state);
    assert.equal(proposals.length, 1);
    assert.equal(proposals[0]?.testId, "a");
  });

  it("proposes the check once when several groups failed without a failed look", () => {
    const state = stateOf([
      { testId: "a", failure: "first problem" },
      { testId: "b", failure: "second problem" },
    ]);
    const proposals = issueProposals(recordOf("qa-landing"), state);
    assert.equal(proposals.length, 1);
    assert.equal(proposals[0]?.kind, "agent-check");
    assert.equal(
      proposals[0]?.fingerprint,
      fingerprintOf(["agent", "qa-landing", "first problem"])
    );
    assert.equal(proposals[0]?.title, "qa-landing: Test a");
    assert.equal(proposals[0]?.problem, "first problem");
  });

  // PINNED: never update this value. It is the label of real issues: a change that breaks it would
  // orphan them, so the change is wrong, not the value.
  it("pins the fingerprint of a Playwright error with a locator", () => {
    const message =
      "TimeoutError: locator.click: Timeout 5000ms exceeded.\nCall log:\n  - waiting for getByRole('button', { name: 'Save' })";
    const state = stateOf([{ testId: "a", failure: message }]);
    assert.equal(
      issueProposals(TEST_RUN, state)[0]?.fingerprint,
      "qa-303d0fda8411"
    );
  });

  // PINNED: never update this value (see above).
  it("pins the fingerprint of an agent check that failed on its RESULT: FAIL line", () => {
    const state = stateOf([
      {
        testId: "a",
        failure: "RESULT: FAIL — the menu does not open on the home page",
      },
    ]);
    assert.equal(
      issueProposals(recordOf("qa-landing"), state)[0]?.fingerprint,
      "qa-98adc37a638c"
    );
  });
});

describe("issueProposals, fingerprints that repeat", () => {
  function checkFingerprint(failure: string): string | undefined {
    const state = stateOf([{ testId: "a", failure }]);
    return issueProposals(recordOf("qa-landing"), state)[0]?.fingerprint;
  }

  function testFingerprints(failures: string[]): (string | undefined)[] {
    return failures.map(
      (failure) =>
        issueProposals(TEST_RUN, stateOf([{ testId: "a", failure }]))[0]
          ?.fingerprint
    );
  }

  it("an agent check's RESULT: FAIL is one fingerprint whatever its prose", () => {
    const first = checkFingerprint(
      "RESULT: FAIL — the menu does not open on the home page"
    );
    const second = checkFingerprint(
      "RESULT:FAIL - 3 of 5 cards show no title (screenshot 04-cards.png)"
    );
    assert.ok(first);
    assert.equal(first, second);
    assert.equal(first, fingerprintOf(["agent", "qa-landing", "RESULT: FAIL"]));
  });

  it("an agent check that failed otherwise keeps a fingerprint of its own", () => {
    const verdict = checkFingerprint("RESULT: FAIL — the menu does not open");
    const hermes = checkFingerprint(
      "Hermes ended with exit code 1 (its log has why)"
    );
    // Timed out: Hermes was stopped and left no error message.
    const timedOut = checkFingerprint("");
    assert.equal(new Set([verdict, hermes, timedOut]).size, 3);
    assert.equal(
      hermes,
      fingerprintOf([
        "agent",
        "qa-landing",
        "Hermes ended with exit code # (its log has why)",
      ])
    );
  });

  it("only a RESULT: FAIL at the start of the cause counts as the verdict", () => {
    assert.notEqual(
      checkFingerprint("The agent said RESULT: FAIL — late"),
      checkFingerprint("RESULT: FAIL — late")
    );
  });

  it("causes without an element that differ in quoted text are two fingerprints", () => {
    const [notFound, serverError] = testFingerprints([
      'Errors during the test: the page shows "not found"',
      'Errors during the test: the page shows "server error"',
    ]);
    assert.ok(notFound);
    assert.notEqual(notFound, serverError);
  });

  it("causes without an element that differ in numbers are one fingerprint", () => {
    const fingerprints = testFingerprints([
      'Errors during the test: the page shows "not found" after 3 tries',
      'Errors during the test: the page shows "not found" after 12 tries',
    ]);
    assert.ok(fingerprints[0]);
    assert.equal(new Set(fingerprints).size, 1);
  });

  it("numbers inside the quoted text go too", () => {
    const fingerprints = testFingerprints([
      'Errors during the test: the page shows "error 500" after 3 tries',
      'Errors during the test: the page shows "error 502" after 12 tries',
    ]);
    assert.ok(fingerprints[0]);
    assert.equal(new Set(fingerprints).size, 1);
  });

  it("grouping still ignores quoted text: one group, its first test's fingerprint", () => {
    const state = stateOf([
      {
        testId: "a",
        failure: 'Errors during the test: the page shows "not found"',
      },
      {
        testId: "b",
        failure: 'Errors during the test: the page shows "server error"',
      },
    ]);
    const proposals = issueProposals(TEST_RUN, state);
    assert.equal(proposals.length, 1);
    assert.equal(proposals[0]?.group?.tests.length, 2);
    assert.equal(
      proposals[0]?.fingerprint,
      testFingerprints([
        'Errors during the test: the page shows "not found"',
      ])[0]
    );
  });
});

describe("fingerprintOf", () => {
  // PINNED: never update these values (see above).
  it("matches known values", () => {
    assert.equal(fingerprintOf(["abc"]), "qa-e71fa2190541");
    assert.equal(fingerprintOf(["test", "x"]), "qa-8d60b4dc858b");
  });
});
