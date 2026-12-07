import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  agentStepsByStep,
  hasAgentStep,
  keptTestPath,
} from "../shared/agent-step.ts";

// An `agent` step's row (console/shared/agent-step.ts): the n-th agent note of the test belongs to
// the n-th agent step that ran; its checks name their screenshots by attachment.

function note(skill: string, report: string, image: string | null): string {
  return JSON.stringify({
    skill,
    origin: "store",
    version: 2,
    outcome: "passed",
    reason: null,
    report,
    checks: [
      {
        question: "The menu opens",
        verdict: "pass",
        confidence: 0.9,
        reason: "it opened",
        image,
      },
    ],
    screenshots: image === null ? [] : [image, "agent-1-menu-marked.png"],
    model: "gpt-5.4-mini",
    usage: null,
  });
}

const STEPS = [
  { stepId: "s1", title: "1 goto: /" },
  { stepId: "s2", title: "2 agent: qa-landing-mobile" },
  { stepId: "s3", title: "3 agent: qa-menu — skipped (template)" },
  { stepId: "s4", title: "4 agent: qa-store-only the pricing page" },
];

describe("agentStepsByStep", () => {
  it("an agent step's note becomes its row: checks with their screenshots, the report", () => {
    const rows = agentStepsByStep({
      steps: STEPS,
      annotations: [
        { type: "file", description: "tests/demo/x.test.yaml" },
        {
          type: "agent",
          description: note(
            "qa-landing-mobile",
            "RESULT: PASS\nAll good.",
            "agent-1-menu.png"
          ),
        },
        {
          type: "agent",
          description: note("qa-store-only", "RESULT: PASS\nPricing.", null),
        },
      ],
      attachments: [
        { name: "agent-1-menu.png", path: "data/menu.png" },
        { name: "agent-1-menu-marked.png", path: "data/menu-marked.png" },
        { name: "agent-1-stream.ndjson", path: "data/stream.ndjson" },
      ],
    });
    const first = rows.get("s2");
    assert.equal(first?.note.skill, "qa-landing-mobile");
    assert.equal(first?.note.report, "RESULT: PASS\nAll good.");
    assert.equal(first?.checks[0]?.note.question, "The menu opens");
    assert.equal(first?.checks[0]?.note.outcome, "pass");
    assert.equal(first?.checks[0]?.shot, "data/menu.png");
    assert.equal(first?.checks[0]?.markedShot, "data/menu-marked.png");
    assert.deepEqual(first?.shots, [
      { name: "agent-1-menu.png", path: "data/menu.png" },
      { name: "agent-1-menu-marked.png", path: "data/menu-marked.png" },
    ]);
    assert.equal(rows.get("s4")?.note.skill, "qa-store-only");
    assert.equal(rows.get("s4")?.checks[0]?.shot, null);
    assert.equal(rows.has("s1"), false);
  });

  it("a crystallizing agent step's row carries its note, by the step's number", () => {
    const crystallized = {
      outcome: "verified",
      why: "a plain run passed (1 run(s))",
      dropped: [],
      notes: [],
      yaml: "suite: S\n",
      file: "/runs/1/crystallized/2-x.crystallized.yaml",
      steps: 3,
      checks: 2,
      spendUsd: 0,
      agentStep: 2,
    };
    const rows = agentStepsByStep({
      steps: STEPS,
      annotations: [
        { type: "agent", description: note("qa-landing-mobile", "", null) },
        { type: "agent", description: note("qa-store-only", "", null) },
        { type: "crystallized", description: JSON.stringify(crystallized) },
        { type: "crystallized", description: "not json" },
      ],
      attachments: [],
    });
    assert.equal(rows.get("s2")?.crystallized, null);
    assert.equal(rows.get("s4")?.crystallized?.yaml, "suite: S\n");
    assert.equal(rows.get("s4")?.crystallized?.steps, 3);
  });

  it("a kept test goes beside the test it came from", () => {
    assert.equal(
      keptTestPath("tests/demo/x.test.yaml", "T"),
      "demo/x-crystallized.test.yaml"
    );
    assert.equal(
      keptTestPath("store:staging/pricing.test.yaml@v3", "T"),
      "staging/pricing-crystallized.test.yaml"
    );
    assert.equal(
      keptTestPath(null, "Open the menu, then Pricing"),
      "authored/open-the-menu-then-pricing-crystallized.test.yaml"
    );
  });

  it("a skipped agent step gets none", () => {
    const rows = agentStepsByStep({
      steps: STEPS,
      annotations: [
        {
          type: "agent",
          description: note("qa-landing-mobile", "RESULT: PASS", null),
        },
        {
          type: "agent",
          description: note("qa-store-only", "RESULT: PASS", null),
        },
      ],
      attachments: [],
    });
    assert.equal(rows.has("s3"), false);
    assert.equal(rows.get("s4")?.note.skill, "qa-store-only");
  });

  it("leaves out a note that does not parse", () => {
    const rows = agentStepsByStep({
      steps: STEPS,
      annotations: [{ type: "agent", description: "{not json" }],
      attachments: [],
    });
    assert.equal(rows.size, 0);
  });
});

describe("an inline agent step's note", () => {
  it("keeps inline: true, which the step's row says instead of a skill", () => {
    const inline = JSON.parse(note("The menu opens", "RESULT: PASS", null));
    const rows = agentStepsByStep({
      steps: [{ stepId: "s1", title: "1 agent: Open the menu" }],
      annotations: [
        {
          type: "agent",
          description: JSON.stringify({
            ...inline,
            origin: "repo",
            inline: true,
          }),
        },
      ],
      attachments: [],
    });
    assert.equal(rows.get("s1")?.note.inline, true);
    assert.equal(rows.get("s1")?.note.origin, "repo");
  });
});

describe("hasAgentStep", () => {
  it("finds a step naming a skill, a skill with arguments and the agent's part written inline", () => {
    assert.equal(hasAgentStep("steps:\n  - agent: qa-landing-mobile\n"), true);
    assert.equal(
      hasAgentStep("steps:\n      - agent:\n          skill: qa-menu\n"),
      true
    );
    assert.equal(
      hasAgentStep("steps:\n  - agent: { do: Open the menu, fail_if: x }\n"),
      true
    );
    assert.equal(hasAgentStep("steps:\n  - { agent: qa-menu }\n"), true);
    assert.equal(hasAgentStep("steps:\r\n  - agent: qa-menu\r\n"), true);
  });

  it("does not take a comment, another step or a word in a value for one", () => {
    assert.equal(hasAgentStep("steps:\n  # - agent: qa-menu\n"), false);
    assert.equal(hasAgentStep("steps:\n  - goto: /agent\n"), false);
    assert.equal(hasAgentStep("steps:\n  - click: agent: x\n"), false);
    assert.equal(hasAgentStep("steps:\n  - agents: qa-menu\n"), false);
    assert.equal(hasAgentStep(""), false);
  });
});
