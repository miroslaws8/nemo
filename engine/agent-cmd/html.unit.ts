import assert from "node:assert/strict";
import { test } from "node:test";
import type { IAgentHtmlInput, IAgentOutcome } from "../types";
import { agentCommand, agentHtml } from "./html";

const JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==";

const OUTCOME: IAgentOutcome = {
  verdict: "fail",
  reason: "RESULT: FAIL — the <b>Pro</b> price is cut off",
  checks: [
    {
      question: "Is every price readable? <script>alert(1)</script>",
      verdict: "fail",
      confidence: 0.9,
      reason: "the Pro price is cut off",
      image: null,
    },
  ],
  notes: ['agent warning: a link to "javascript:alert(1)" & more'],
  report: "I scrolled.\n<img src=x onerror=alert(1)>\nRESULT: FAIL",
  model: "gpt-6-luna",
  spendUsd: 0.034,
  screenshots: [
    { name: "01-check.png", file: "/r/01-check.png" },
    { name: "02-<menu>.png", file: "/r/02.png" },
    { name: "03-bad.png", file: "/r/03.png" },
  ],
};

function input(overrides: Partial<IAgentHtmlInput> = {}): IAgentHtmlInput {
  return {
    outcome: OUTCOME,
    task: 'check the "pricing" page <reads> well',
    url: "https://example.com/pricing?a=1&b=<2>",
    device: "a phone (Pixel 7)",
    checkedAt: "2026-12-07 10:00 UTC",
    version: "0.4.0",
    steps: [
      { title: "Scroll the whole <pricing> page", error: null, retried: false },
      {
        title: "Look at 01-check.png",
        error: "the <image> is too large",
        retried: true,
      },
    ],
    screenshots: new Map([
      ["01-check.png", JPEG],
      ["02-<menu>.png", JPEG],
      // Not a JPEG data URI: never embedded.
      ["03-bad.png", 'data:image/jpeg;base64,x" onerror="alert(1)'],
    ]),
    command: agentCommand(
      "https://example.com/pricing",
      'check the "pricing" page <reads> well'
    ),
    ...overrides,
  };
}

test("everything a site or the agent controls is escaped; no script, no outside request", () => {
  const html = agentHtml(input());
  assert.doesNotMatch(html, /<script/);
  assert.doesNotMatch(html, /<b>Pro<\/b>/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /onerror="alert/);
  assert.doesNotMatch(html, /<reads>|<pricing>|<menu>|<image>/);
  assert.match(html, /the &lt;b&gt;Pro&lt;\/b&gt; price is cut off/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(
    html,
    /default-src 'none'; img-src data:; style-src 'unsafe-inline'/
  );
  assert.doesNotMatch(
    html,
    /src="https?:|href="(?!https:\/\/github\.com\/miroslaws8\/nemo")/
  );
});

test("the head of the report: the task, the URL, the device, the model, the verdict, the spend", () => {
  const html = agentHtml(input());
  assert.match(html, /check the &quot;pricing&quot; page &lt;reads&gt; well/);
  assert.match(html, /https:\/\/example\.com\/pricing\?a=1&amp;b=&lt;2&gt;/);
  assert.match(html, /a phone \(Pixel 7\)/);
  assert.match(html, /gpt-6-luna/);
  assert.match(html, /spent about \$0\.03/);
  assert.match(html, /class="verdict fail">❌ FAIL: RESULT: FAIL/);
  assert.match(
    agentHtml(
      input({
        outcome: {
          ...OUTCOME,
          verdict: "pass",
          reason: "nothing in fail_if happened",
        },
      })
    ),
    /class="verdict pass">✅ PASS: nothing in fail_if happened/
  );
  assert.match(
    agentHtml(
      input({
        outcome: {
          ...OUTCOME,
          verdict: "review",
          reason: "the agent did not run: no key",
        },
      })
    ),
    /class="verdict review">⚠️ NOT SURE: the agent did not run: no key/
  );
});

test("the steps, the checks, the notes, the report and every screenshot", () => {
  const html = agentHtml(input());
  assert.match(
    html,
    /<ol><li>Scroll the whole &lt;pricing&gt; page<\/li><li>Look at 01-check\.png<div class="step-error">this step failed: the &lt;image&gt; is too large — the agent retried<\/div><\/li><\/ol>/
  );
  assert.match(html, /✗ Is every price readable\? &lt;script&gt;/);
  assert.match(
    html,
    /agent warning: a link to &quot;javascript:alert\(1\)&quot; &amp; more/
  );
  assert.match(html, /<pre>I scrolled\./);
  assert.equal(html.split(`<img src="${JPEG}"`).length - 1, 2);
  assert.match(html, /<code>02-&lt;menu&gt;\.png<\/code>/);
  assert.match(
    html,
    /<code>03-bad\.png<\/code><\/figcaption><p class="none">This screenshot could not be read\.<\/p>/
  );
  const none = agentHtml(
    input({ outcome: { ...OUTCOME, screenshots: [] }, steps: [] })
  );
  assert.match(none, /The agent took no screenshots\./);
  assert.doesNotMatch(none, /The steps the agent took/);
});

test("the footer names the command that ran it", () => {
  assert.match(
    agentHtml(input()),
    /<footer>Tested by the <a href="https:\/\/github\.com\/miroslaws8\/nemo">nemo<\/a> agent · <code>npx nemo-qa agent https:\/\/example\.com\/pricing &quot;check the \\&quot;pricing\\&quot; page &lt;reads&gt; well&quot;<\/code><\/footer>/
  );
});
