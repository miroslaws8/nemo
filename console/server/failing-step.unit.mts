import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { failingStepOf } from "../shared/failures.ts";

describe("failingStepOf", () => {
  it("is the deepest failed step", () => {
    const steps = [
      { stepId: "a", parentId: null, depth: 0, status: "failed" as const },
      { stepId: "b", parentId: "a", depth: 1, status: "failed" as const },
    ];
    assert.equal(failingStepOf(steps)?.stepId, "b");
  });

  it("leaves out a step that failed inside a step that passed (an explorer's misclick)", () => {
    const steps = [
      { stepId: "x", parentId: null, depth: 0, status: "passed" as const },
      { stepId: "x1", parentId: "x", depth: 1, status: "failed" as const },
      { stepId: "y", parentId: null, depth: 0, status: "failed" as const },
    ];
    assert.equal(failingStepOf(steps)?.stepId, "y");
  });
});
