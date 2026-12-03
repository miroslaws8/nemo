import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { exploreNoteSchema } from "../ai/explore/note";
import {
  criticalsMessage,
  exploreOptionsOf,
  exploreSetup,
  extendedTimeout,
  partialWalkReview,
} from "./explore";
import type {
  IAiRunContext,
  IEnvironment,
  IJudgedFinding,
  IModelClient,
} from "../types";
import {
  DEFAULT_CRITICAL_RULE,
  DEFAULT_EXPLORE_CHECKLIST,
} from "../ai/settings-schema";

function modelClient(role: string): IModelClient {
  return {
    role,
    model: role,
    complete: async () => {
      throw new Error("not called");
    },
  };
}

const EXPLORE_SETTINGS = {
  model: "tools",
  maxActions: 30,
  minConfidence: 0.7,
  timeCapMs: 600_000,
  avoid: [],
  readPosts: [],
  checklist: DEFAULT_EXPLORE_CHECKLIST,
  critical: DEFAULT_CRITICAL_RULE,
};

function ai(
  overrides: Partial<IAiRunContext> = {},
  explore: typeof EXPLORE_SETTINGS | null = EXPLORE_SETTINGS
): IAiRunContext {
  return {
    settings: {
      models: {},
      judge: {
        model: "fast",
        escalateTo: null,
        minConfidence: 0.7,
        retries: 0,
        blocking: true,
      },
      budgetUsdPerRun: 1,
      author: null,
      explore,
    },
    primary: modelClient("fast"),
    escalation: null,
    explore: modelClient("tools"),
    ...overrides,
  };
}

const ENVIRONMENT = { explores: true } as const;

function environment(explores: boolean): Pick<IEnvironment, "explores"> {
  return { explores };
}

describe("the explore step", () => {
  test("the short form is the focus", () => {
    assert.deepEqual(exploreOptionsOf("Look at the pricing page."), {
      focus: "Look at the pricing page.",
      failIf: [],
      accept: [],
      stayUnder: null,
      maxActions: null,
    });
    const full = exploreOptionsOf({
      focus: "Look at the pricing page.",
      fail_if: ["a plan shows no price"],
      accept: ["FAQ .* wording"],
      stay_under: "/pricing",
      max_actions: 12,
    });
    assert.deepEqual(full.failIf, ["a plan shows no price"]);
    assert.ok(full.accept[0].test("faq answer wording"));
    assert.equal(full.stayUnder, "/pricing");
    assert.equal(full.maxActions, 12);
  });

  test("off where the environment does not explore, AI is off, or there is no ai.explore", () => {
    assert.match(
      String(exploreSetup(environment(false), ai())),
      /explore: false/
    );
    assert.match(String(exploreSetup(environment(true), null)), /AI is off/);
    assert.match(
      String(exploreSetup(environment(true), ai({}, null))),
      /no ai\.explore/
    );
  });

  test("the second look uses the explore model when escalate_to is unset", () => {
    const setup = exploreSetup(ENVIRONMENT, ai());
    assert.ok(typeof setup !== "string");
    assert.equal(setup.confirmClient.role, "tools");
    const escalated = exploreSetup(
      ENVIRONMENT,
      ai({ escalation: modelClient("strong") })
    );
    assert.ok(typeof escalated !== "string");
    assert.equal(escalated.confirmClient.role, "strong");
  });

  test("the failure lists every critical finding with its page", () => {
    const judged = (title: string, url: string): IJudgedFinding => ({
      outcome: "critical",
      secondLook: "yes: r",
      finding: {
        input: {
          category: "functional",
          severity: "critical",
          confidence: 0.9,
          title,
          details: "",
          regions: [],
        },
        url,
        at: 1,
        evidence: {
          before: null,
          after: { png: Buffer.from([1]), aria: "", url, top: 0, focus: null },
          action: null,
          networkErrors: [],
          blockedWrites: [],
        },
        markedPng: Buffer.from([1]),
      },
    });
    const message = criticalsMessage([
      judged("Start does nothing", "https://example.com/pricing"),
      judged("No price on Pro", "https://example.com/pricing#pro"),
    ]);
    assert.match(message, /explore found 2 critical problems/);
    assert.match(
      message,
      /- Start does nothing \(https:\/\/example\.com\/pricing\)/
    );
    assert.match(message, /- No price on Pro/);
  });

  test("a walk cut short is marked for review; a finished one or the action limit is not", () => {
    assert.equal(partialWalkReview(null), null);
    assert.equal(
      partialWalkReview("reached 30 tool calls without finishing"),
      null
    );
    assert.equal(
      partialWalkReview("the run's AI budget is spent"),
      "explored partly: the run's AI budget is spent"
    );
    assert.equal(
      partialWalkReview("rate limited"),
      "explored partly: rate limited"
    );
  });

  test("the test's timeout grows by the walk and the judging, unless it has none", () => {
    assert.equal(extendedTimeout(300_000, 600_000, 180_000), 1_080_000);
    assert.equal(extendedTimeout(0, 600_000, 180_000), 0);
  });

  test("the note's shape round-trips", () => {
    const note = {
      focus: "the pricing page",
      outcome: "explored",
      reason: null,
      covered: "pricing and its toggle",
      actions: 7,
      accepted: 1,
      stoppedBecause: null,
      findings: [
        {
          category: "visual",
          outcome: "warning",
          confidence: 0.8,
          title: "Cut-off price",
          details: "d",
          url: "https://example.com/pricing",
          secondLook: null,
          attachment: "explore-1-1",
        },
      ],
    };
    assert.deepEqual(
      exploreNoteSchema.parse(JSON.parse(JSON.stringify(note))),
      note
    );
  });
});
