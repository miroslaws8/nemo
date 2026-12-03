import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  DEFAULT_CRITICAL_RULE,
  DEFAULT_EXPLORE_CHECKLIST,
} from "../settings-schema";
import { explorerSystemPrompt, exploreWalk } from "./walk";
import type {
  IEvidence,
  IExploreDeps,
  IExploreSettings,
  IModelClient,
  IModelReply,
  IModelToolCall,
} from "../../types";

type IQueued = IModelToolCall[] | string | Error;

let callNumber = 0;

function call(name: string, input: unknown = {}): IModelToolCall {
  callNumber += 1;
  return { id: `call_${callNumber}`, name, input };
}

function stubClient(queue: IQueued[]): IModelClient {
  return {
    role: "tools",
    model: "m-1",
    async complete(): Promise<IModelReply> {
      const next = queue.shift();
      if (next === undefined) {
        throw new Error("no more replies queued");
      }
      if (next instanceof Error) {
        throw next;
      }
      return {
        text: typeof next === "string" ? next : "",
        toolCalls: typeof next === "string" ? [] : next,
        usage: { inputTokens: 1, outputTokens: 1 },
        refused: false,
      };
    },
  };
}

const SETTINGS: IExploreSettings = {
  model: "tools",
  maxActions: 30,
  minConfidence: 0.7,
  timeCapMs: 600_000,
  avoid: ["delete"],
  readPosts: [],
  checklist: DEFAULT_EXPLORE_CHECKLIST,
  critical: DEFAULT_CRITICAL_RULE,
};

const FINDING = {
  category: "visual",
  severity: "warning",
  confidence: 0.9,
  title: "The price is cut off",
  details: "The yearly price is cut off at the right edge.",
  regions: [{ x: 10, y: 20, width: 100, height: 30, note: "cut off" }],
};

function deps(
  client: IModelClient,
  overrides: Partial<IExploreDeps> = {}
): IExploreDeps & { marked: number } {
  let looks = 0;
  let clock = 1000;
  const result = {
    marked: 0,
    client,
    settings: SETTINGS,
    focus: "the pricing page",
    failIf: [],
    observe: async (): Promise<IEvidence> => {
      looks += 1;
      return {
        png: Buffer.from([looks]),
        aria: "- main",
        url: `https://example.com/page-${looks}`,
        top: 0,
        focus: null,
      };
    },
    act: async () => ({ error: null, stop: null }),
    rateLimitedSince: () => null,
    networkErrorsSince: () => [],
    now: () => {
      clock += 10;
      return clock;
    },
    maxActions: 30,
    mark: async () => {
      result.marked += 1;
      return Buffer.from("marked");
    },
    ...overrides,
  };
  return result;
}

describe("exploreWalk", () => {
  test("keeps a reported finding with the evidence of the last action", async () => {
    const client = stubClient([
      [call("click", { args: { button: "Yearly" } })],
      [call("report_finding", FINDING)],
      [call("finish", { covered: "the pricing page and its toggle" })],
    ]);
    const walkDeps = deps(client);
    const walk = await exploreWalk(walkDeps);
    assert.equal(walk.findings.length, 1);
    const [finding] = walk.findings;
    assert.equal(finding.evidence.action, 'click {"button":"Yearly"}');
    assert.equal(finding.evidence.before?.url, "https://example.com/page-1");
    assert.equal(finding.evidence.after.url, "https://example.com/page-2");
    assert.equal(finding.url, "https://example.com/page-2");
    assert.equal(finding.markedPng.toString(), "marked");
    assert.equal(walkDeps.marked, 1);
    assert.equal(walk.covered, "the pricing page and its toggle");
    assert.equal(walk.stoppedBecause, null);
  });

  test("a malformed report_finding is answered with the error and not kept", async () => {
    const client = stubClient([
      [call("report_finding", { title: "x" })],
      [call("finish", { covered: "the page" })],
    ]);
    const walk = await exploreWalk(deps(client));
    assert.equal(walk.findings.length, 0);
    assert.equal(walk.turns[0].ok, false);
    assert.match(walk.turns[0].result, /^error:/);
  });

  test("after a 429 the walk ends rate limited and drops later findings", async () => {
    let limitedAt: number | null = null;
    let reports = 0;
    const client = stubClient([
      [call("report_finding", FINDING)],
      [call("report_finding", { ...FINDING, title: "An empty list of plans" })],
      [call("finish", { covered: "never reached" })],
    ]);
    const walkDeps = deps(client, {
      mark: async () => {
        reports += 1;
        if (reports === 2) {
          // The fake clock reports the first finding at 1020 and the second at 1030: the 429
          // came between them.
          limitedAt = 1025;
        }
        return Buffer.from("marked");
      },
      rateLimitedSince: () => limitedAt,
    });
    const walk = await exploreWalk(walkDeps);
    assert.equal(walk.stoppedBecause, "rate limited");
    assert.deepEqual(
      walk.findings.map((finding) => finding.input.title),
      ["The price is cut off"]
    );
  });

  test("max actions ends the walk with what was found", async () => {
    const client = stubClient([
      [call("report_finding", FINDING)],
      [call("click", { args: { button: "Monthly" } })],
      [call("click", { args: { button: "Yearly" } })],
    ]);
    const walk = await exploreWalk(deps(client, { maxActions: 3 }));
    assert.equal(walk.findings.length, 1);
    assert.equal(walk.stoppedBecause, "reached 3 tool calls without finishing");
    assert.equal(walk.covered, null);
  });

  test("a model error mid-walk keeps what was found", async () => {
    const client = stubClient([
      [call("report_finding", FINDING)],
      new Error("the run's AI budget is spent"),
    ]);
    const walk = await exploreWalk(deps(client));
    assert.equal(walk.findings.length, 1);
    assert.equal(walk.stoppedBecause, "the run's AI budget is spent");
  });

  test("a step that leaves the site stops the walk", async () => {
    const client = stubClient([
      [call("click", { args: { role: "link", name: "Twitter" } })],
    ]);
    const walk = await exploreWalk(
      deps(client, {
        act: async () => ({ error: null, stop: "it left the site" }),
      })
    );
    assert.equal(walk.stoppedBecause, "it left the site");
  });

  test("the system prompt carries every checklist line and each fail_if as critical", () => {
    const prompt = explorerSystemPrompt(SETTINGS, ["a plan shows no price"]);
    for (const line of DEFAULT_EXPLORE_CHECKLIST) {
      assert.ok(prompt.includes(line.hunt), line.category);
    }
    assert.ok(prompt.includes(DEFAULT_CRITICAL_RULE));
    assert.match(prompt, /critical: a plan shows no price/);
  });
});
