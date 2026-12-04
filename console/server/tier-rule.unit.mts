import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { tierFor } from "../shared/tier-rule.ts";
import type { ITierInfo } from "../shared/types.ts";

const tiers: ITierInfo[] = [
  { name: "smoke", description: null, needs: [], readOnly: true, agent: false },
  {
    name: "regression",
    description: null,
    needs: ["smoke"],
    readOnly: false,
    agent: false,
  },
  {
    name: "ai",
    description: null,
    needs: [],
    readOnly: false,
    agent: true,
  },
];

describe("tierFor", () => {
  it("moves a read-only test that writes to the first tier that may", () => {
    assert.equal(
      tierFor("smoke", { writes: true, agent: false }, tiers),
      "regression"
    );
  });

  it("moves a test with an agent step to a tier that allows it", () => {
    assert.equal(tierFor("smoke", { writes: false, agent: true }, tiers), "ai");
  });

  it("keeps a tier that satisfies", () => {
    assert.equal(
      tierFor("regression", { writes: true, agent: false }, tiers),
      "regression"
    );
  });

  it("picks the first tier when there is none yet", () => {
    assert.equal(
      tierFor(null, { writes: false, agent: false }, tiers),
      "smoke"
    );
  });

  it("keeps the current tier when none satisfies", () => {
    assert.equal(
      tierFor("smoke", { writes: true, agent: true }, [tiers[0]]),
      "smoke"
    );
  });
});
