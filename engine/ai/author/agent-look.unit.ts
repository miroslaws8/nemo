import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  agentLookOfferedTier,
  agentLookProblem,
  agentLookSchema,
  agentLookTier,
  agentLookToolOf,
} from "./agent-look";

const TIERS = {
  smoke: { agent: false, read_only: true },
  regression: { agent: false, read_only: false },
  look: { agent: true, read_only: true },
  ai: { agent: true, read_only: false },
};

describe("the agent look's tier (by the tiers' agent setting, never a name)", () => {
  test("the first tier with agent: true the environment allows", () => {
    assert.equal(agentLookTier(TIERS, null, false), "look");
    assert.equal(agentLookTier(TIERS, ["smoke", "ai"], false), "ai");
  });

  test("a draft that writes takes an agent tier that is not read_only", () => {
    assert.equal(agentLookTier(TIERS, null, true), "ai");
    assert.equal(agentLookTier(TIERS, ["smoke", "look"], true), null);
  });

  test("none when no allowed tier allows agent", () => {
    assert.equal(agentLookTier(TIERS, ["smoke", "regression"], false), null);
    assert.equal(
      agentLookTier({ smoke: { agent: false, read_only: true } }, null, false),
      null
    );
  });

  test("offered only with ai.agent and an agent tier", () => {
    const agent = { model: "tools", maxTurns: 30, timeCapMs: 60_000 };
    assert.equal(agentLookOfferedTier(agent, TIERS, null), "look");
    assert.equal(agentLookOfferedTier(null, TIERS, null), null);
    assert.equal(agentLookOfferedTier(agent, TIERS, ["smoke"]), null);
  });
});

describe("the agent_look tool", () => {
  test("takes do (required), fail_if and checks; nothing else", () => {
    assert.ok(agentLookSchema.safeParse({ do: "look at the menu" }).success);
    assert.ok(
      agentLookSchema.safeParse({
        do: ["open the menu", "look at each link"],
        fail_if: "a link is cut off",
        checks: ["Is every link readable?"],
      }).success
    );
    assert.ok(!agentLookSchema.safeParse({}).success);
    assert.ok(
      !agentLookSchema.safeParse({ do: "x", safety: "records_activity" })
        .success
    );
  });

  test("its tool schema is an object with do required and no safety", () => {
    const tool = agentLookToolOf();
    assert.equal(tool.name, "agent_look");
    assert.equal(tool.schema.type, "object");
    assert.deepEqual(tool.schema.required, ["do"]);
    const properties = tool.schema.properties;
    assert.ok(typeof properties === "object" && properties !== null);
    assert.ok(!("safety" in properties));
    assert.ok(!("$schema" in tool.schema));
  });

  test("a look the inline skill accepts has no problem", () => {
    assert.equal(
      agentLookProblem({ do: "look at the pricing cards" }, "pricing"),
      null
    );
    // The verification's test title is "author: <goal>"; a goal may be 500 characters.
    assert.equal(
      agentLookProblem({ do: "look" }, `author: ${"g".repeat(500)}`),
      null
    );
  });
});
