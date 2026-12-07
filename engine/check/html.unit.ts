import assert from "node:assert/strict";
import { test } from "node:test";
import type { ICheckReport } from "../types";
import { checkHtml, escapeHtml, screenshotKey } from "./html";
import { failedCheckReport } from "./report";

const JPEG = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";

const REPORT: ICheckReport = {
  version: "0.3.0",
  url: "https://preview.example.com/?q=<x>",
  baseUrl: "https://preview.example.com",
  ok: false,
  error: null,
  devices: ["desktop", "phone"],
  phoneDevice: "Pixel 7",
  pages: [
    { path: "/", device: "desktop", ok: true, problems: [] },
    {
      path: '/"><script>alert(1)</script>',
      device: "desktop",
      ok: false,
      problems: [
        {
          kind: "console",
          message: "console error: <img src=x onerror=alert(2)> & 'quotes'",
        },
      ],
    },
    { path: "/", device: "phone", ok: true, problems: [] },
    {
      path: '/"><script>alert(1)</script>',
      device: "phone",
      ok: true,
      problems: [],
    },
  ],
  skipped: [
    { path: "/app<b>", reason: "redirects to https://app.example.com" },
  ],
  counts: { pages: 2, checks: 4, passed: 3, problems: 1 },
  reportDirs: [],
  reportUrl: null,
};

function render(screenshots: [string, string][] = []): string {
  return checkHtml({
    report: REPORT,
    checkedAt: "2026-12-07 10:00 UTC",
    screenshots: new Map(screenshots),
  });
}

test("what a site controls is escaped: paths, messages, the URL", () => {
  const html = render();
  assert.doesNotMatch(html, /<script>alert/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /<b>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(
    html,
    /console error: &lt;img src=x onerror=alert\(2\)&gt; &amp; &#39;quotes&#39;/
  );
  assert.match(html, /https:\/\/preview\.example\.com\/\?q=&lt;x&gt;/);
  assert.equal(
    escapeHtml(`<a href="x">'&'</a>`),
    "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;"
  );
});

test("every page appears on every device, with its screenshot when there is one", () => {
  const html = render([
    [screenshotKey("desktop", "/"), JPEG],
    [screenshotKey("phone", "/"), JPEG],
  ]);
  // A row per page, a card per page and device.
  assert.equal(html.match(/<tr><td><code>/g)?.length, 2);
  assert.equal(
    html.match(/<div class="shot (?:desktop|phone)(?: bad)?" id=/g)?.length,
    4
  );
  for (const index of [0, 1, 2, 3]) {
    assert.match(html, new RegExp(`href="#shot-${index}"`));
    assert.match(html, new RegExp(`id="shot-${index}"`));
  }
  assert.equal(html.match(/<img src="data:image\/jpeg;base64,/g)?.length, 2);
  assert.equal(html.match(/No screenshot\./g)?.length, 2);
  assert.match(html, /❌ 1 problem: 3 of 4 checks passed/);
  assert.match(html, /Phone \(Pixel 7\)/);
  assert.match(html, /Not checked/);
  assert.match(html, /nemo-qa 0\.3\.0/);
  assert.match(html, /2026-12-07 10:00 UTC/);
  assert.match(
    html,
    /Checked by <a href="https:\/\/github\.com\/miroslaws8\/nemo">nemo<\/a> · <code>npx nemo-qa check https:\/\/preview\.example\.com\/\?q=&lt;x&gt;<\/code>/
  );
});

test("it asks for nothing over the network, and embeds only JPEG data URIs", () => {
  const html = render([
    [
      screenshotKey("desktop", "/"),
      'https://evil.example/x.jpg" onerror="alert(3)',
    ],
    [screenshotKey("phone", "/"), "data:image/svg+xml;base64,PHN2Zz4="],
  ]);
  assert.match(
    html,
    /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'" \/>/
  );
  assert.doesNotMatch(html, /evil\.example|svg\+xml/);
  // The only http(s) address outside the escaped text is nemo's own link.
  assert.deepEqual(
    [...html.matchAll(/(?:src|href)="(https?:[^"]*)"/g)].map(
      (match) => match[1]
    ),
    ["https://github.com/miroslaws8/nemo"]
  );
  assert.match(html, /prefers-color-scheme: dark/);
  assert.match(html, /<meta name="viewport"/);
});

test("a check that could not run says why", () => {
  const html = checkHtml({
    report: failedCheckReport(
      {
        version: "0.3.0",
        url: "https://down.example.com",
        devices: ["desktop"],
        phoneDevice: "Pixel 7",
        reportUrl: null,
      },
      "https://down.example.com does not load: net::ERR_NAME_NOT_RESOLVED"
    ),
    checkedAt: "now",
    screenshots: new Map(),
  });
  assert.match(html, /could not run/);
  assert.match(html, /ERR_NAME_NOT_RESOLVED/);
  assert.doesNotMatch(html, /<table>/);
});
