import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type Page } from "@playwright/test";
import { parse } from "yaml";
import type {
  IAgentEvidence,
  ICapturedAction,
  ICrystalDraft,
  IFinalPage,
  IProvenance,
  ITarget,
  IVerifyRun,
} from "../types";
import { crystallizeSafetyRefusal, sendsRefusal } from "./annotate";
import { startCapture } from "./capture";
import {
  draftYaml,
  failedStepWhy,
  freshFile,
  proposalPath,
  provenanceHeader,
  sourceOfStep,
  writeNew,
  writeProposal,
} from "./draft";
import {
  finalPageOf,
  groundAssertions,
  namesPath,
  quotedTexts,
  uncoveredFailIf,
} from "./ground";
import {
  crystallizedCounts,
  crystallizedNoteSchema,
  readCrystallizedNote,
} from "./note";
import { holdsSecret, secretValues, simplifyActions } from "./simplify";
import { MAX_DROPS, verifyDraft } from "./verify";

const SITE = "https://shop.test";

function at(seconds: number): number {
  return 1_000_000 + seconds * 1000;
}

describe("simplifying what the agent did", () => {
  test("a navigation right after a click is the click's; the start page again is no goto", () => {
    const actions: ICapturedAction[] = [
      { kind: "navigate", url: `${SITE}/`, at: at(0) },
      {
        kind: "click",
        target: { button: "Open menu" },
        fragile: false,
        at: at(5),
        url: `${SITE}/`,
      },
      {
        kind: "click",
        target: { role: "link", name: "Pricing" },
        fragile: false,
        at: at(10),
        url: `${SITE}/`,
      },
      { kind: "navigate", url: `${SITE}/pricing`, at: at(11) },
    ];
    assert.deepEqual(simplifyActions(actions, `${SITE}/`, SITE, []).steps, [
      { keyword: "click", args: { button: "Open menu" } },
      { keyword: "click", args: { role: "link", name: "Pricing" } },
    ]);
  });

  test("repeated navigations to the same page are dropped; a page left untouched too", () => {
    const actions: ICapturedAction[] = [
      { kind: "navigate", url: `${SITE}/about`, at: at(10) },
      { kind: "navigate", url: `${SITE}/about`, at: at(20) },
      { kind: "navigate", url: `${SITE}/pricing`, at: at(30) },
      { kind: "navigate", url: `${SITE}/pricing`, at: at(40) },
    ];
    assert.deepEqual(simplifyActions(actions, `${SITE}/`, SITE, []).steps, [
      { keyword: "goto", args: "/pricing" },
    ]);
  });

  test("a dead end is dropped: a click that led away, then straight back", () => {
    const actions: ICapturedAction[] = [
      {
        kind: "click",
        target: { role: "link", name: "Blog" },
        fragile: false,
        at: at(5),
        url: `${SITE}/`,
      },
      { kind: "navigate", url: `${SITE}/blog`, at: at(6) },
      // Back at once (within the window): still a navigation of its own.
      { kind: "navigate", url: `${SITE}/`, at: at(7) },
      {
        kind: "click",
        target: { role: "link", name: "Pricing" },
        fragile: false,
        at: at(30),
        url: `${SITE}/`,
      },
      { kind: "navigate", url: `${SITE}/pricing`, at: at(31) },
    ];
    assert.deepEqual(simplifyActions(actions, `${SITE}/`, SITE, []).steps, [
      { keyword: "click", args: { role: "link", name: "Pricing" } },
    ]);
  });

  test("a dead end from a page acted on loads that page again, as the agent's did", () => {
    const actions: ICapturedAction[] = [
      {
        kind: "click",
        target: { button: "Open menu" },
        fragile: false,
        at: at(5),
        url: `${SITE}/`,
      },
      {
        kind: "click",
        target: { role: "link", name: "About" },
        fragile: false,
        at: at(10),
        url: `${SITE}/`,
      },
      { kind: "navigate", url: `${SITE}/about`, at: at(11) },
      { kind: "navigate", url: `${SITE}/`, at: at(12) },
      {
        kind: "click",
        target: { button: "Open menu" },
        fragile: false,
        at: at(20),
        url: `${SITE}/`,
      },
      // A reload of a page acted on is kept: it closes the menu.
      { kind: "navigate", url: `${SITE}/`, at: at(30) },
    ];
    // Each reload of the page starts it afresh: what was done there before it is gone with it.
    assert.deepEqual(simplifyActions(actions, `${SITE}/`, SITE, []).steps, []);
  });

  test("a menu opened, a dead end, the menu opened again: one menu, one link, no stray goto", () => {
    // The live run's sequence: the menu, its Pricing link, straight back home, the menu again,
    // then Pricing (by script: the footer's, replaced by the menu's).
    const menu: ITarget = { button: "Open menu", in: "banner" };
    const pricing: ITarget = { role: "link", name: "Pricing", in: "dialog" };
    const actions: ICapturedAction[] = [
      {
        kind: "click",
        target: menu,
        fragile: false,
        at: at(5),
        url: `${SITE}/`,
      },
      {
        kind: "click",
        target: pricing,
        fragile: false,
        at: at(10),
        url: `${SITE}/`,
      },
      { kind: "navigate", url: `${SITE}/pricing`, at: at(11) },
      { kind: "navigate", url: `${SITE}/`, at: at(40) },
      {
        kind: "click",
        target: menu,
        fragile: false,
        at: at(50),
        url: `${SITE}/`,
      },
      {
        kind: "click",
        target: pricing,
        fragile: false,
        at: at(55),
        url: `${SITE}/`,
      },
      { kind: "navigate", url: `${SITE}/pricing`, at: at(56) },
    ];
    assert.deepEqual(simplifyActions(actions, `${SITE}/`, SITE, []).steps, [
      { keyword: "click", args: menu },
      { keyword: "click", args: pricing },
    ]);
  });

  test("a page reloaded after something was done there loses it: the reload is no step", () => {
    const actions: ICapturedAction[] = [
      {
        kind: "click",
        target: { role: "link", name: "Pricing" },
        fragile: false,
        at: at(1),
        url: `${SITE}/`,
      },
      { kind: "navigate", url: `${SITE}/pricing`, at: at(2) },
      {
        kind: "click",
        target: { button: "Yearly" },
        fragile: false,
        at: at(10),
        url: `${SITE}/pricing`,
      },
      { kind: "navigate", url: `${SITE}/pricing`, at: at(30) },
    ];
    assert.deepEqual(simplifyActions(actions, `${SITE}/`, SITE, []).steps, [
      { keyword: "click", args: { role: "link", name: "Pricing" } },
    ]);
  });

  test("what a person could not click: a goto in its place, or nothing; each said", () => {
    const actions: ICapturedAction[] = [
      {
        kind: "goto",
        url: `${SITE}/pricing`,
        note: "the agent clicked a link no one could reach (Pricing): the test goes to /pricing",
        at: at(5),
      },
      { kind: "navigate", url: `${SITE}/pricing`, at: at(6) },
      {
        kind: "skip",
        note: "left out: the agent clicked a control no one could reach (Buy)",
        at: at(10),
        url: `${SITE}/pricing`,
      },
    ];
    const simplified = simplifyActions(actions, `${SITE}/`, SITE, []);
    assert.deepEqual(simplified.steps, [{ keyword: "goto", args: "/pricing" }]);
    assert.deepEqual(simplified.notes, [
      "the agent clicked a link no one could reach (Pricing): the test goes to /pricing",
      "left out: the agent clicked a control no one could reach (Buy)",
    ]);
  });

  test("typing in the same field is one fill; the click that focused it is the fill's", () => {
    const field = { label: "Search" };
    const actions: ICapturedAction[] = [
      { kind: "click", target: field, fragile: false, at: at(1), url: SITE },
      {
        kind: "fill",
        target: field,
        value: "sho",
        secret: false,
        at: at(2),
        url: SITE,
      },
      {
        kind: "fill",
        target: field,
        value: "shoes",
        secret: false,
        at: at(3),
        url: SITE,
      },
      { kind: "press", key: "Enter", at: at(4), url: SITE },
      { kind: "navigate", url: `${SITE}/search?q=shoes`, at: at(5) },
    ];
    assert.deepEqual(simplifyActions(actions, `${SITE}/`, SITE, []).steps, [
      { keyword: "fill", args: { label: "Search", value: "shoes" } },
      { keyword: "press", args: "Enter" },
    ]);
  });

  test("a password field, a typed secret and pages off the site are left out, and said", () => {
    const actions: ICapturedAction[] = [
      {
        kind: "fill",
        target: { label: "Password" },
        value: "",
        secret: true,
        at: at(1),
        url: SITE,
      },
      {
        kind: "fill",
        target: { label: "Token" },
        value: "abc-sk-live-123456",
        secret: false,
        at: at(2),
        url: SITE,
      },
      { kind: "navigate", url: "https://elsewhere.test/x", at: at(20) },
      {
        kind: "click",
        target: { text: "Out" },
        fragile: false,
        at: at(25),
        url: "https://elsewhere.test/x",
      },
    ];
    const simplified = simplifyActions(actions, `${SITE}/`, SITE, [
      "sk-live-123456",
    ]);
    assert.deepEqual(simplified.steps, []);
    assert.equal(simplified.notes.length, 3);
    assert.match(simplified.notes.join("\n"), /password field/);
    assert.match(simplified.notes.join("\n"), /key, token or password/);
    assert.match(simplified.notes.join("\n"), /off the site/);
  });

  test("a goto keeps no token of its query or fragment; a page off the site is said by its origin only", () => {
    const actions: ICapturedAction[] = [
      {
        kind: "navigate",
        url: "https://accounts.example.com/o/oauth2/auth?client_id=1&state=s3cr3t&redirect_uri=x",
        at: at(1),
      },
      {
        kind: "navigate",
        url: `${SITE}/auth/callback?code=abc123&state=xyz&lang=en&page=2#access_token=tok`,
        at: at(10),
      },
      {
        kind: "click",
        target: { button: "Go" },
        fragile: false,
        at: at(15),
        url: `${SITE}/auth/callback`,
      },
      {
        kind: "navigate",
        url: `${SITE}/files?X-Amz-Signature=f00&accessToken=t0k&apiKey=k3y&magic_link=m&otp=1&session_id=s&sig=g&jwt=j&id_token=i&q=shoes#reviews`,
        at: at(30),
      },
    ];
    const simplified = simplifyActions(actions, `${SITE}/`, SITE, []);
    assert.deepEqual(simplified.steps, [
      { keyword: "goto", args: "/auth/callback?lang=en&page=2" },
      { keyword: "click", args: { button: "Go" } },
      { keyword: "goto", args: "/files?q=shoes#reviews" },
    ]);
    assert.deepEqual(simplified.notes, [
      "left out: a page off the site (https://accounts.example.com)",
    ]);
    assert.doesNotMatch(
      JSON.stringify(simplified),
      /abc123|xyz|tok|s3cr3t|f00|t0k|k3y|client_id/
    );
  });

  test("secrets: the values of key, token and password variables", () => {
    const secrets = secretValues({
      QA_AI_OPENAI_KEY: "sk-abcdef",
      QA_STAGING_PASSWORD: "hunter22",
      QA_STAGING_EMAIL: "qa@example.com",
      SHORT_TOKEN: "abc",
    });
    assert.deepEqual(secrets, ["sk-abcdef", "hunter22"]);
    assert.equal(holdsSecret("value: sk-abcdef", secrets), true);
    assert.equal(holdsSecret("qa@example.com", secrets), false);
  });
});

describe("grounding the agent's checks as assertions", () => {
  let browser: Browser;
  let page: Page;
  before(async () => {
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 400, height: 800 } });
    await page.route(`${SITE}/**`, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<html><body style="margin:0">
          <h1>Pricing</h1>
          <p>Pro</p><p>Pro</p>
          <p>$9 a month</p>
          <p style="display:none">Hidden plan</p>
        </body></html>`,
      })
    );
    await page.goto(`${SITE}/pricing`);
  });
  after(async () => {
    await browser.close();
  });

  const evidence: IAgentEvidence = {
    report:
      'Opened the menu, went to /pricing. The page shows "Pricing" and "$9 a month"; plans "Pro" and "Hidden plan", and "Missing text".',
    checks: [
      {
        question: "Is every price readable?",
        verdict: "pass",
        confidence: 0.9,
        reason: "the price `$9 a month` is large",
        image: null,
      },
      {
        question: "Is there a free plan?",
        verdict: "fail",
        confidence: 0.8,
        reason: null,
        image: null,
      },
    ],
    failIf: [
      "the page shows an error, 404 or 5xx, or something a user would see as broken: cut-off or overlapping text, a broken image, sideways scrolling",
    ],
    phone: true,
  };

  test("a quoted text is kept only where the final page shows it exactly once", async () => {
    const assertions = await groundAssertions(
      evidence,
      finalPageOf(page, SITE)
    );
    const steps = assertions.map((assertion) => assertion.step);
    assert.deepEqual(steps, [
      { keyword: "expect_url", args: { contains: "/pricing" } },
      { keyword: "expect_visible", args: { text: "Pricing" } },
      { keyword: "expect_visible", args: { text: "$9 a month" } },
      { keyword: "expect_fits_width", args: true },
      { keyword: "ai_check", args: "Is every price readable?" },
      {
        keyword: "ai_check",
        args: "Is the page free of these problems: something a user would see as broken; cut-off or overlapping text; a broken image?",
      },
    ]);
  });

  test("a page wider than the window gets no width check; its fail_if clause goes to the judge", async () => {
    const wide: IFinalPage = {
      path: "/",
      visibleCount: async () => 0,
      overflowPx: async () => 120,
    };
    const assertions = await groundAssertions(
      { ...evidence, report: null, checks: [] },
      wide
    );
    assert.deepEqual(
      assertions.map((assertion) => assertion.step),
      [
        {
          keyword: "ai_check",
          args: "Is the page free of these problems: something a user would see as broken; cut-off or overlapping text; a broken image; sideways scrolling?",
        },
      ]
    );
  });

  test("quoted texts, paths and fail_if clauses", () => {
    assert.deepEqual(
      quotedTexts({
        ...evidence,
        report:
          'Saw "Buy", “Sign up”, "https://x.test", "/pricing" and "a.png".',
        checks: [],
      }),
      ["Buy", "Sign up"]
    );
    assert.equal(
      namesPath("final URL: https://shop.test/pricing", "/pricing"),
      true
    );
    assert.equal(namesPath("went to /pricing-old", "/pricing"), false);
    assert.equal(namesPath("anything", "/"), false);
    assert.deepEqual(
      uncoveredFailIf(["a 500 error", "the logo is missing"], false),
      ["the logo is missing"]
    );
  });
});

function sampleDraft(): ICrystalDraft {
  return {
    suite: { suite: "The agent on shop.test", tier: "ai", tags: ["agent"] },
    test: { name: "open the pricing" },
    prelude: [{ goto: "/" }],
    actions: [{ keyword: "click", args: { role: "link", name: "Pricing" } }],
    assertions: [
      {
        step: { keyword: "expect_visible", args: { text: "Pro" } },
        about: 'expect_visible "Pro"',
      },
      {
        step: { keyword: "ai_check", args: "Is every price readable?" },
        about: 'ai_check "Is every price readable?"',
      },
      {
        step: { keyword: "expect_url", args: { contains: "/pricing" } },
        about: "expect_url /pricing",
      },
    ],
  };
}

const PROVENANCE: IProvenance = {
  date: "2026-12-07",
  version: "0.3.0",
  model: "gpt-6-luna",
  task: "open the mobile menu and go to the pricing page",
  verdict: "PASS",
  dropped: [],
  notes: [],
  proposal: false,
};

describe("verifying the draft", () => {
  test("a failing assertion is dropped and the test runs again; then it is kept", async () => {
    const rounds: number[] = [];
    const outcome = await verifyDraft(
      sampleDraft(),
      async (draft, round): Promise<IVerifyRun> => {
        rounds.push(draft.assertions.length);
        return round === 1
          ? { passed: false, why: "not visible", assertion: 0 }
          : { passed: true };
      }
    );
    assert.equal(outcome.verified, true);
    assert.deepEqual(rounds, [3, 2]);
    assert.deepEqual(outcome.dropped, ['expect_visible "Pro" (not visible)']);
    if (outcome.verified) {
      assert.deepEqual(
        outcome.draft.assertions.map((assertion) => assertion.about),
        ['ai_check "Is every price readable?"', "expect_url /pricing"]
      );
    }
  });

  test(`at most ${MAX_DROPS} drops: then nothing is kept`, async () => {
    const outcome = await verifyDraft(sampleDraft(), async () => ({
      passed: false,
      why: "failed",
      assertion: 0,
    }));
    assert.equal(outcome.verified, false);
    assert.equal(outcome.dropped.length, MAX_DROPS);
    assert.equal(outcome.runs, MAX_DROPS + 1);
  });

  test("a failing step that is not an assertion keeps nothing at once", async () => {
    const outcome = await verifyDraft(sampleDraft(), async () => ({
      passed: false,
      why: "the click found no link",
      assertion: null,
    }));
    assert.deepEqual(outcome, {
      verified: false,
      why: "the click found no link",
      dropped: [],
      runs: 1,
    });
  });
});

describe("the crystallized file", () => {
  test("its header: when, which model, the task, the verdict, what was dropped", () => {
    const header = provenanceHeader({
      ...PROVENANCE,
      dropped: ['expect_visible "Pro" (not visible)'],
      proposal: true,
    }).join("\n");
    assert.match(
      header,
      /^# Crystallized by nemo 0\.3\.0 from an agent run on 2026-12-07, model gpt-6-luna\./
    );
    assert.match(
      header,
      /# Task: open the mobile menu and go to the pricing page/
    );
    assert.match(header, /# The agent's verdict: PASS/);
    assert.match(header, /dropped expect_visible "Pro" \(not visible\)/);
    assert.match(header, /A proposal: its test is unchanged/);
    for (const line of header.split("\n")) {
      assert.ok(line.startsWith("#"), line);
    }
  });

  test("the test: the suite's keys, its title marked crystallized (never the title of the test it came from), tagged crystallized, its steps in order", () => {
    const text = draftYaml(sampleDraft(), PROVENANCE);
    const document: unknown = parse(text);
    assert.deepEqual(document, {
      suite: "The agent on shop.test (crystallized)",
      tier: "ai",
      tags: ["agent", "crystallized"],
      tests: [
        {
          name: "open the pricing",
          steps: [
            { goto: "/" },
            { click: { role: "link", name: "Pricing" } },
            { expect_visible: { text: "Pro" } },
            { ai_check: "Is every price readable?" },
            { expect_url: { contains: "/pricing" } },
          ],
        },
      ],
    });
  });

  test("the source: the steps before the crystallizing agent step; why not, otherwise", () => {
    const text = [
      "suite: S",
      "tier: ai",
      "tests:",
      "  - name: T",
      "    only: true",
      "    steps:",
      "      - goto: /",
      "      - click: { text: Menu }",
      "      - agent: { do: look, crystallize: true }",
      "      - expect_visible: { text: After }",
      "  - name: Twice",
      "    steps:",
      "      - agent: { do: first }",
      "      - agent: { do: second, crystallize: true }",
    ].join("\n");
    assert.deepEqual(sourceOfStep(text, "T", 1), {
      suite: { suite: "S", tier: "ai" },
      test: { name: "T" },
      prelude: [{ goto: "/" }, { click: { text: "Menu" } }],
    });
    assert.match(
      String(sourceOfStep(text, "Twice", 1)),
      /agent step comes before it/
    );
    assert.match(String(sourceOfStep(text, "T", 2)), /not in a template/);
    assert.match(String(sourceOfStep(text, "Nope", 1)), /no test named/);
  });

  test("never over a file that is there", () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-crystal-"));
    try {
      const file = path.join(folder, "tests", "agent", "pricing.test.yaml");
      assert.equal(freshFile(file), file);
      assert.equal(writeNew(file, "first"), true);
      assert.equal(writeNew(file, "second"), false);
      assert.equal(fs.readFileSync(file, "utf8"), "first");
      assert.equal(
        freshFile(file),
        path.join(folder, "tests", "agent", "pricing-2.test.yaml")
      );
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  test("a proposal per test and agent step, next to its test; never over a file there, never through a link", () => {
    assert.equal(
      proposalPath("tests/ai/agent.test.yaml", "Opens the menu", 1),
      "tests/ai/agent.opens-the-menu.crystallized.yaml"
    );
    assert.equal(
      proposalPath("tests/ai/agent.test.yaml", "Opens the menu", 3),
      "tests/ai/agent.opens-the-menu-agent-3.crystallized.yaml"
    );
    assert.notEqual(
      proposalPath("tests/ai/agent.test.yaml", "Reads the prices", 1),
      proposalPath("tests/ai/agent.test.yaml", "Opens the menu", 1)
    );
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "nemo-crystal-"));
    try {
      const file = path.join(folder, "agent.menu.crystallized.yaml");
      assert.equal(writeProposal(file, "first"), file);
      // One the person edited since stays as it is: the next goes beside it.
      fs.writeFileSync(file, "edited");
      const second = writeProposal(file, "second");
      assert.equal(second, path.join(folder, "agent.menu.crystallized-2.yaml"));
      assert.equal(fs.readFileSync(file, "utf8"), "edited");
      assert.equal(fs.readFileSync(second, "utf8"), "second");
      // A link where the proposal goes is never written through.
      const target = path.join(folder, "elsewhere.txt");
      fs.writeFileSync(target, "kept");
      const linked = path.join(folder, "agent.linked.crystallized.yaml");
      fs.symlinkSync(target, linked);
      const written = writeProposal(linked, "proposal");
      assert.notEqual(written, linked);
      assert.equal(fs.readFileSync(target, "utf8"), "kept");
      assert.equal(fs.readFileSync(written, "utf8"), "proposal");
      const dangling = path.join(folder, "agent.dangling.crystallized.yaml");
      fs.symlinkSync(path.join(folder, "nowhere.txt"), dangling);
      assert.notEqual(writeProposal(dangling, "proposal"), dangling);
      assert.equal(fs.existsSync(path.join(folder, "nowhere.txt")), false);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  test("a failing step is named: its place, its keyword and target, the error's first line", () => {
    assert.equal(
      failedStepWhy(
        2,
        4,
        { click: { role: "link", name: "Pricing", in: "contentinfo" } },
        "locator.click: Timeout 15000ms exceeded.\nCall log: …"
      ),
      "step 3 of 4 (click {role: link, name: Pricing, in: contentinfo}) failed: locator.click: Timeout 15000ms exceeded."
    );
    assert.equal(
      failedStepWhy(0, 1, { goto: "/pricing" }, "net::ERR_ABORTED"),
      "step 1 of 1 (goto /pricing) failed: net::ERR_ABORTED"
    );
    const long = failedStepWhy(
      0,
      1,
      { expect_visible: { text: "x".repeat(300) } },
      "no"
    );
    assert.ok(long.length < 200, long);
  });

  test("the counts say the whole test and the agent's part", () => {
    const base = {
      outcome: "verified" as const,
      why: "a plain run passed",
      dropped: [],
      notes: [],
      yaml: "suite: S",
      file: null,
      spendUsd: 0,
      agentStep: 1,
    };
    assert.equal(
      crystallizedCounts({ ...base, steps: 0, checks: 1, testSteps: 3 }),
      "the test has 3 steps (none from the agent), 1 check"
    );
    assert.equal(
      crystallizedCounts({ ...base, steps: 2, checks: 2, testSteps: 5 }),
      "the test has 5 steps (2 from the agent), 2 checks"
    );
    // An older note, without the test's own count.
    assert.equal(
      crystallizedCounts({ ...base, steps: 1, checks: 0 }),
      "1 step from the agent, 0 checks"
    );
  });

  test("crystallized only from a read-only agent, and only when nothing was sent anywhere", () => {
    assert.equal(crystallizeSafetyRefusal("read_only"), null);
    assert.match(
      crystallizeSafetyRefusal("records_activity") ?? "",
      /only a read_only agent is crystallized/
    );
    assert.equal(sendsRefusal({ writes: [], elsewhere: [] }), null);
    assert.equal(
      sendsRefusal({
        writes: ["POST /api/drafts", "POST /api/drafts"],
        elsewhere: [
          "POST https://api.hsforms.com/submissions/v3/integration/submit",
        ],
      }),
      "it sends what a read-only test must not (blocked here, sent by a plain run): POST /api/drafts, POST https://api.hsforms.com/submissions/v3/integration/submit"
    );
  });

  test("the note reads back; anything else is not one", () => {
    const note = {
      outcome: "verified",
      why: "a plain run passed",
      dropped: [],
      notes: [],
      yaml: "suite: S",
      file: "/tmp/x.crystallized.yaml",
      steps: 2,
      checks: 3,
      spendUsd: 0.001,
      agentStep: 1,
    };
    assert.deepEqual(
      readCrystallizedNote(JSON.stringify(note)),
      crystallizedNoteSchema.parse(note)
    );
    assert.equal(readCrystallizedNote("{}"), null);
    assert.equal(readCrystallizedNote("not json"), null);
  });
});

describe("capturing what happens on the page", () => {
  let browser: Browser;
  before(async () => {
    browser = await chromium.launch();
  });
  after(async () => {
    await browser.close();
  });

  const HOME = `<html><body>
    <button aria-label="Open menu" onclick="this.setAttribute('aria-label','Close menu');document.getElementById('menu').hidden=false">≡</button>
    <nav id="menu" hidden><a href="/pricing">Pricing</a></nav>
    <label>Search <input id="q"></label>
    <label>Password <input type="password" id="pw"></label>
  </body></html>`;

  test("clicks, typing and keys become actions with the recorder's locators; a password's value is never read", async () => {
    const context = await browser.newContext();
    try {
      await context.route(`${SITE}/**`, (route) =>
        route.fulfill({
          contentType: "text/html",
          body: route.request().url().endsWith("/pricing")
            ? "<html><body><h1>Pricing</h1></body></html>"
            : HOME,
        })
      );
      const page = await context.newPage();
      await page.goto(`${SITE}/`);
      const capture = await startCapture(page);
      await page.getByRole("button", { name: "Open menu" }).click();
      await page.getByLabel("Search").pressSequentially("shoes");
      await page.getByLabel("Password").fill("hunter22-secret");
      await page.keyboard.press("Tab");
      await page.getByRole("link", { name: "Pricing" }).click();
      await page.waitForURL(`${SITE}/pricing`);
      const actions = await capture.stop();
      const shown = actions.map((action) =>
        action.kind === "navigate"
          ? { kind: action.kind, url: action.url }
          : action.kind === "press"
          ? { kind: action.kind, key: action.key }
          : action.kind === "fill"
          ? {
              kind: action.kind,
              target: action.target,
              value: action.value,
              secret: action.secret,
            }
          : action.kind === "click"
          ? { kind: action.kind, target: action.target }
          : { kind: action.kind }
      );
      assert.deepEqual(shown, [
        // Relabelled once clicked: still named as it was when the agent clicked it.
        { kind: "click", target: { button: "Open menu" } },
        {
          kind: "fill",
          target: { label: "Search" },
          value: "shoes",
          secret: false,
        },
        {
          kind: "fill",
          target: { label: "Password" },
          value: "",
          secret: true,
        },
        { kind: "press", key: "Tab" },
        // Within its landmark, the same whether it was still there to check or gone.
        {
          kind: "click",
          target: { role: "link", name: "Pricing", in: "navigation" },
        },
        { kind: "navigate", url: `${SITE}/pricing` },
      ]);
      assert.equal(JSON.stringify(actions).includes("hunter22"), false);
      // Taken off: nothing more is recorded.
      await page.goto(`${SITE}/`);
      assert.equal(
        await page.evaluate(() =>
          Object.keys(window).some((key) => key.startsWith("__nemoCapture"))
        ),
        false
      );
    } finally {
      await context.close();
    }
  });
  test("a control a modal hid once clicked keeps its role and name, not CSS", async () => {
    const context = await browser.newContext();
    try {
      await context.route(`${SITE}/**`, (route) =>
        route.fulfill({
          contentType: "text/html",
          body: `<html><body><div id="main"><header><div><button aria-label="Open menu" onclick="document.getElementById('main').setAttribute('aria-hidden','true');document.getElementById('menu').hidden=false">=</button></div></header></div>
            <div id="menu" role="dialog" hidden><a href="/pricing">Pricing</a></div></body></html>`,
        })
      );
      const page = await context.newPage();
      await page.goto(`${SITE}/`);
      const capture = await startCapture(page);
      await page.getByRole("button", { name: "Open menu" }).click();
      await page.getByRole("dialog").waitFor();
      const actions = await capture.stop();
      assert.deepEqual(
        actions.map((action) =>
          action.kind === "click" ? action.target : action.kind
        ),
        [{ button: "Open menu", in: "banner" }]
      );
    } finally {
      await context.close();
    }
  });
  // A phone page with its menu open over everything (fixed, full screen), and a footer far below
  // that has the same Pricing link: the agent's script clicks the footer's.
  const COVERED = (menuLinks: string): string => `<html><body style="margin:0">
    <header><button aria-label="Open menu" onclick="document.getElementById('menu').hidden=false">=</button></header>
    <main style="height:5000px">Hi <button id="visible" onclick="this.textContent='Done'">Visible</button></main>
    <footer><a href="/pricing?ref=footer">Pricing</a><button id="buy">Buy</button></footer>
    <div id="menu" role="dialog" hidden style="position:fixed;inset:0;background:#fff;z-index:9">${menuLinks}</div>
  </body></html>`;

  async function coveredRun(
    menuLinks: string,
    act: (page: Page) => Promise<void>
  ): Promise<{ actions: ICapturedAction[]; scrolled: number }> {
    const context = await browser.newContext({
      viewport: { width: 400, height: 800 },
    });
    try {
      await context.route(`${SITE}/**`, (route) =>
        route.fulfill({
          contentType: "text/html",
          body: route.request().url().includes("/pricing")
            ? "<html><body><h1>Pricing</h1></body></html>"
            : COVERED(menuLinks),
        })
      );
      const page = await context.newPage();
      await page.goto(`${SITE}/`);
      const capture = await startCapture(page);
      await page.getByRole("button", { name: "Open menu" }).click();
      await act(page);
      const scrolled = await page
        .evaluate(() => window.scrollY)
        .catch(() => -1);
      await page.waitForTimeout(300);
      return { actions: await capture.stop(), scrolled };
    } finally {
      await context.close();
    }
  }

  const shownOf = (actions: ICapturedAction[]): unknown[] =>
    actions.map((action) =>
      action.kind === "click"
        ? { click: action.target, note: action.note ?? null }
        : action.kind === "navigate"
        ? { navigate: new URL(action.url).pathname }
        : action.kind === "goto"
        ? { goto: action.url, note: action.note }
        : action.kind === "skip"
        ? { skip: action.note }
        : action.kind
    );

  test("a link clicked by script where no one could (under the open menu): the menu's own link instead", async () => {
    const { actions } = await coveredRun(
      `<a href="/pricing?ref=footer">Pricing</a>`,
      async (page) => {
        await page.evaluate(() => {
          const footer = document.querySelector("footer a");
          if (footer instanceof HTMLElement) {
            footer.click();
          }
        });
        await page.waitForURL(/\/pricing/);
      }
    );
    const shown = shownOf(actions);
    assert.deepEqual(shown.slice(0, 2), [
      { click: { button: "Open menu", in: "banner" }, note: null },
      {
        click: { role: "link", name: "Pricing", in: "dialog" },
        note: 'the agent clicked the link "Pricing" by script where no one could (covered or out of reach): the test clicks the same link where a person can',
      },
    ]);
    assert.deepEqual(shown[2], { navigate: "/pricing" });
  });

  test("no such link a person could reach: a goto to its page, said; another control: left out, said", async () => {
    const { actions, scrolled } = await coveredRun(
      `<a href="/about">About</a>`,
      async (page) => {
        await page.evaluate(() => {
          for (const selector of ["footer button", "main button"]) {
            const control = document.querySelector(selector);
            if (control instanceof HTMLElement) {
              control.click();
            }
          }
        });
        await page.evaluate(() => {
          const footer = document.querySelector("footer a");
          if (footer instanceof HTMLElement) {
            footer.click();
          }
        });
        await page.waitForURL(/\/pricing/);
      }
    );
    // Its look below the fold put the page back where it was.
    assert.equal(scrolled, 0);
    assert.deepEqual(shownOf(actions), [
      { click: { button: "Open menu", in: "banner" }, note: null },
      {
        skip: 'left out: the agent clicked the button "Buy" by script where no one could (covered or out of reach)',
      },
      // Behind the open menu too: a person could not have clicked it either.
      {
        skip: 'left out: the agent clicked the button "Visible" by script where no one could (covered or out of reach)',
      },
      {
        goto: `${SITE}/pricing?ref=footer`,
        note: 'the agent clicked the link "Pricing" by script where no one could (covered or out of reach): the test goes to its page',
      },
      { navigate: "/pricing" },
    ]);
  });

  test("a control clicked by script that a person could click too is recorded as it is", async () => {
    const context = await browser.newContext({
      viewport: { width: 400, height: 800 },
    });
    try {
      await context.route(`${SITE}/**`, (route) =>
        route.fulfill({ contentType: "text/html", body: COVERED("") })
      );
      const page = await context.newPage();
      await page.goto(`${SITE}/`);
      const capture = await startCapture(page);
      await page.evaluate(() => {
        const control = document.querySelector("main button");
        if (control instanceof HTMLElement) {
          control.click();
        }
      });
      const actions = await capture.stop();
      assert.deepEqual(shownOf(actions), [
        { click: { button: "Visible", in: "main" }, note: null },
      ]);
    } finally {
      await context.close();
    }
  });

  test("a link the page has twice (header and footer) is told apart by its landmark", async () => {
    const context = await browser.newContext();
    try {
      await context.route(`${SITE}/**`, (route) =>
        route.fulfill({
          contentType: "text/html",
          body: route.request().url().endsWith("/pricing")
            ? "<html><body><h1>Pricing</h1></body></html>"
            : `<html><body><header><a href="/pricing">Pricing</a></header><main>Hi</main><footer><a href="/pricing">Pricing</a></footer></body></html>`,
        })
      );
      const page = await context.newPage();
      await page.goto(`${SITE}/`);
      const capture = await startCapture(page);
      await page
        .getByRole("banner")
        .getByRole("link", { name: "Pricing" })
        .click();
      await page.waitForURL(`${SITE}/pricing`);
      const actions = await capture.stop();
      assert.deepEqual(
        actions.flatMap((action) =>
          action.kind === "click" ? [action.target] : []
        ),
        [{ role: "link", name: "Pricing", in: "banner" }]
      );
    } finally {
      await context.close();
    }
  });
});
