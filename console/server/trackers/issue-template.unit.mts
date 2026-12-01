import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { liveEventSchema } from "../../../engine/reporters/live-events.ts";
import { runRecordSchema } from "../../shared/api.ts";
import { issueProposals } from "../../shared/failures.ts";
import type { IPlaceholder } from "../../shared/issue-placeholders.ts";
import { emptyRunState, reduceRun } from "../../shared/reducer.ts";
import type { IRunRecord, IRunState, IStepAi } from "../../shared/types.ts";
import {
  placeholderValues,
  renderTemplate,
  unknownPlaceholders,
} from "./issue-template.ts";

function stateOf(look: IStepAi | null): IRunState {
  const attempt = { testId: "a", retry: 0 };
  const bodies: Record<string, unknown>[] = [
    {
      type: "run.begin",
      runId: "r1",
      env: "staging",
      profile: "smoke",
      workers: 1,
      tests: [
        {
          testId: "a",
          project: "chromium",
          spec: "engine/yaml.spec.ts",
          file: "tests/quiz.test.yaml",
          suite: "Quizzes",
          title: "Create quiz",
          tags: [],
        },
      ],
    },
    { type: "test.begin", ...attempt, lane: 0 },
  ];
  if (look !== null) {
    bodies.push(
      {
        type: "step.begin",
        ...attempt,
        stepId: "s0",
        parentId: null,
        title: "Look",
        kind: "other",
        yaml: null,
      },
      {
        type: "step.end",
        ...attempt,
        stepId: "s0",
        ms: 5,
        error: null,
        ai: look,
      }
    );
  }
  bodies.push({
    type: "test.end",
    ...attempt,
    status: look === null ? "failed" : "passed",
    outcome: look === null ? "unexpected" : "expected",
    ms: 10,
    errors:
      look === null
        ? [
            {
              message:
                "Timeout 5000ms exceeded.\nCall log:\n  waiting for locator('#save')",
              yaml: { file: "tests/quiz.test.yaml", line: 12 },
            },
          ]
        : [],
    annotations: [],
    attachments: [],
  });
  return bodies
    .map((body, seq) =>
      liveEventSchema.parse({ ...body, seq, ts: "2026-12-01T10:00:00.000Z" })
    )
    .reduce(reduceRun, emptyRunState());
}

function recordOf(agent: boolean): IRunRecord {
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
    startedBy: "ann@example.com",
    ref: "develop",
    sha: "abc1234def5678",
    agent: agent ? { skill: "qa-landing", model: "gpt" } : null,
  });
}

function valuesOf(
  agentLook: boolean,
  runUrl: string | null = "https://console.example/runs/r1"
): Record<IPlaceholder, string> {
  const look: IStepAi = {
    question: "Is the hero visible?",
    verdict: "fail",
    confidence: 0.9,
    reason: "The hero is cut off",
    image: "01.png",
  };
  const run = recordOf(agentLook);
  const state = stateOf(agentLook ? look : null);
  const proposal = issueProposals(run, state)[0];
  assert.ok(proposal);
  return placeholderValues({
    run,
    state,
    proposal,
    runUrl,
    createdBy: "bob@example.com",
  });
}

describe("issue templates", () => {
  it("renders every placeholder of a test failure", () => {
    const values = valuesOf(false);
    assert.equal(
      renderTemplate("[${env}] ${title}: ${problem}", values),
      "[staging] Create quiz: Timeout 5000ms exceeded."
    );
    assert.equal(values.branch, "develop");
    assert.equal(values.commit, "abc1234");
    assert.equal(values["run.id"], "r1");
    assert.equal(values["run.url"], "https://console.example/runs/r1");
    assert.equal(values.started_by, "ann@example.com");
    assert.equal(values.created_by, "bob@example.com");
    assert.equal(values["test.title"], "Create quiz");
    assert.equal(values["test.suite"], "Quizzes");
    assert.equal(values["test.file"], "tests/quiz.test.yaml");
    assert.equal(values["test.line"], "12");
    assert.equal(values["failure.cause"], "Timeout 5000ms exceeded.");
    assert.match(
      values["failure.message"],
      /^Timeout 5000ms exceeded\.\nCall log:/
    );
    assert.equal(
      values["failure.tests"],
      "- Create quiz (tests/quiz.test.yaml)"
    );
    assert.equal(values["failure.count"], "1");
  });

  it("agent placeholders are empty for a test failure", () => {
    const values = valuesOf(false);
    for (const name of [
      "agent.skill",
      "agent.check",
      "agent.verdict",
      "agent.model",
    ] as const) {
      assert.equal(values[name], "", name);
    }
  });

  it("test placeholders are empty for an agent look", () => {
    const values = valuesOf(true);
    for (const name of [
      "test.title",
      "test.suite",
      "test.file",
      "test.line",
      "step.title",
      "failure.cause",
      "failure.message",
      "failure.tests",
      "failure.count",
    ] as const) {
      assert.equal(values[name], "", name);
    }
    assert.equal(values["agent.skill"], "qa-landing");
    assert.equal(values["agent.model"], "gpt");
    assert.equal(values["agent.check"], "Is the hero visible?");
    assert.equal(values["agent.verdict"], "The hero is cut off");
  });

  it("run.url is empty in local mode", () => {
    assert.equal(valuesOf(false, null)["run.url"], "");
  });

  it("unknownPlaceholders finds typos", () => {
    assert.deepEqual(unknownPlaceholders("${tset.title} ${env}"), [
      "tset.title",
    ]);
  });

  it("unknownPlaceholders finds a hyphen typo", () => {
    assert.deepEqual(unknownPlaceholders("${test-title} ${env}"), [
      "test-title",
    ]);
  });

  it("a stray ${ does not swallow a real placeholder", () => {
    const values = valuesOf(false);
    const text = "${ never closed ${env}";
    assert.equal(renderTemplate(text, values), "${ never closed staging");
    assert.deepEqual(unknownPlaceholders(text), []);
  });

  it("${} is left alone", () => {
    const values = valuesOf(false);
    assert.equal(renderTemplate("a ${} b", values), "a ${} b");
    assert.deepEqual(unknownPlaceholders("a ${} b"), []);
  });

  it("leaves text without placeholders as is", () => {
    const values = valuesOf(false);
    const text = "costs $5 and ${ never closed";
    assert.equal(renderTemplate(text, values), text);
    assert.deepEqual(unknownPlaceholders(text), []);
  });
});
