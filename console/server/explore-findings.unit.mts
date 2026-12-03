import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { exploresByStep } from "../shared/explore.ts";

function note(attachmentPrefix: string, title: string): string {
  return JSON.stringify({
    focus: "the pricing page",
    outcome: "explored",
    reason: null,
    covered: "pricing",
    actions: 4,
    accepted: 0,
    stoppedBecause: null,
    findings: [
      {
        category: "visual",
        outcome: "warning",
        confidence: 0.8,
        title,
        details: "d",
        url: "https://example.com/pricing",
        secondLook: null,
        attachment: `${attachmentPrefix}-1`,
      },
    ],
  });
}

const STEPS = [
  { stepId: "s1", title: "1 goto: /" },
  { stepId: "s2", title: "2 explore: the pricing page" },
  { stepId: "s3", title: "3 explore: the menu — skipped (template)" },
  { stepId: "s4", title: "4 explore: the FAQ" },
];

describe("exploresByStep", () => {
  it("gives the n-th explore note to the n-th explore step that ran", () => {
    const explores = exploresByStep({
      steps: STEPS,
      annotations: [
        { type: "explore", description: note("explore-1", "Cut-off price") },
        { type: "explore", description: note("explore-2", "A typo") },
      ],
      attachments: [{ name: "explore-1-1", path: "data/shot-1.png" }],
    });
    assert.equal(explores.get("s2")?.note.findings[0].title, "Cut-off price");
    assert.equal(explores.has("s3"), false);
    assert.equal(explores.get("s4")?.note.findings[0].title, "A typo");
    assert.equal(
      explores.get("s2")?.shots.get("explore-1-1"),
      "data/shot-1.png"
    );
    assert.equal(explores.get("s4")?.shots.get("explore-2-1"), undefined);
  });

  it("leaves out a note that does not parse", () => {
    const explores = exploresByStep({
      steps: STEPS,
      annotations: [{ type: "explore", description: "{not json" }],
      attachments: [],
    });
    assert.equal(explores.size, 0);
  });

  it("an off note has no findings and is still shown", () => {
    const off = JSON.stringify({
      focus: "the pricing page",
      outcome: "off",
      reason: "exploring is off on this environment (explore: false)",
      covered: null,
      actions: 0,
      accepted: 0,
      stoppedBecause: null,
      findings: [],
    });
    const explores = exploresByStep({
      steps: STEPS,
      annotations: [{ type: "explore", description: off }],
      attachments: [],
    });
    assert.equal(explores.get("s2")?.note.outcome, "off");
  });
});
