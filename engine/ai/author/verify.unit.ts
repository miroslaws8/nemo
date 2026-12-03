import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { chromium, devices } from "@playwright/test";
import { attachedTargetProblem, launchAgentBrowser } from "../../agent-browser";
import {
  agentStepsVerdict,
  aiChecksVerdict,
  parseAuthorArgs,
  verificationBrowser,
} from "./verify";

describe("pnpm author's arguments", () => {
  test("--name value and --name=value both work", () => {
    assert.deepEqual(
      parseAuthorArgs(["--env=demo", "the", "menu", "--verify", "2", "--save"]),
      {
        environment: "demo",
        goal: "the menu",
        verify: 2,
        save: true,
      }
    );
    assert.equal(
      parseAuthorArgs(["--env", "staging", "x"]).environment,
      "staging"
    );
  });

  test("an unknown option or a bad --verify is refused", () => {
    assert.throws(() => parseAuthorArgs(["--evn", "demo", "x"]), /--evn/);
    assert.throws(() => parseAuthorArgs(["--verify=9", "x"]), /verify/);
  });
});

describe("ai_check annotations of a verification", () => {
  const note = (outcome: string): { type: string; description: string } => ({
    type: "ai_check",
    description: JSON.stringify({ outcome }),
  });

  test("all judged pass", () => {
    assert.equal(aiChecksVerdict([note("pass"), { type: "other" }], 1), null);
  });

  test("one not judged pass, or one missing", () => {
    assert.match(aiChecksVerdict([note("unsure")], 1) ?? "", /unsure/);
    assert.ok(aiChecksVerdict([], 1) !== null);
  });
});

describe("agent notes of a verification", () => {
  const note = (
    outcome: string,
    reason: string | null = null
  ): { type: string; description: string } => ({
    type: "agent",
    description: JSON.stringify({
      skill: "qa-inline-step",
      origin: "repo",
      inline: true,
      version: null,
      outcome,
      reason,
      report: null,
      checks: [],
      screenshots: [],
      model: null,
      usage: null,
    }),
  });

  test("every agent step passed", () => {
    assert.equal(agentStepsVerdict([note("passed"), { type: "x" }], 1), null);
    assert.equal(agentStepsVerdict([], 0), null);
  });

  test("not run (AI off, no key) leaves the draft unverified, with the reason", () => {
    const why = agentStepsVerdict(
      [note("not_run", "QA_AI_OPENAI_KEY is not set")],
      1
    );
    assert.match(why ?? "", /not_run/);
    assert.match(why ?? "", /QA_AI_OPENAI_KEY/);
  });

  test("a missing or unreadable note leaves it unverified", () => {
    assert.match(agentStepsVerdict([], 1) ?? "", /1 agent step/);
    assert.match(
      agentStepsVerdict([{ type: "agent", description: "{" }], 1) ?? "",
      /unreadable/
    );
  });
});

describe("the browser a verification runs in", () => {
  type IFakeBrowser = { name: string; close(): Promise<void> };
  const closed: string[] = [];
  const fake = (name: string): IFakeBrowser => ({
    name,
    close: async () => {
      closed.push(name);
    },
  });

  test("without an agent step: the run's own browser, no port, nothing launched or closed", async () => {
    closed.length = 0;
    let launched = 0;
    const chosen = await verificationBrowser(false, fake("own"), async () => {
      launched += 1;
      return { browser: fake("agent"), port: 9333 };
    });
    assert.equal(chosen.browser.name, "own");
    assert.equal(chosen.cdpPort, null);
    await chosen.close();
    assert.equal(launched, 0);
    assert.deepEqual(closed, []);
  });

  test("with an agent step: the agent browser and its port, closed afterwards", async () => {
    closed.length = 0;
    const chosen = await verificationBrowser(true, fake("own"), async () => ({
      browser: fake("agent"),
      port: 9333,
    }));
    assert.equal(chosen.browser.name, "agent");
    assert.equal(chosen.cdpPort, 9333);
    await chosen.close();
    assert.deepEqual(closed, ["agent"]);
  });

  test("a real agent browser: the draft's page, on the device, is attachable at the port", async () => {
    const own = await chromium.launch();
    const chosen = await verificationBrowser(true, own, () =>
      launchAgentBrowser(chromium, {
        launchOptions: {},
        headless: true,
        channel: undefined,
      })
    );
    try {
      assert.notEqual(chosen.browser, own);
      assert.ok(chosen.cdpPort !== null);
      const context = await chosen.browser.newContext({
        ...devices["Pixel 7"],
        baseURL: "http://127.0.0.1:9",
      });
      const page = await context.newPage();
      assert.equal(await attachedTargetProblem(page, chosen.cdpPort), null);
      await context.close();
    } finally {
      await chosen.close();
      await own.close();
    }
  });
});
