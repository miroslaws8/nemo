import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { agentStepsByStep } from "../shared/agent-step.ts";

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
