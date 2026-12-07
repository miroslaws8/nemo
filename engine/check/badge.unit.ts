import assert from "node:assert/strict";
import { test } from "node:test";
import type { ICheckReport } from "../types";
import { badgeSvg, checkBadge, checkBadgeSchema, textWidth } from "./badge";
import { failedCheckReport } from "./report";

const CONTEXT = {
  version: "0.3.0",
  url: "https://example.com",
  devices: ["desktop" as const],
  phoneDevice: "Pixel 7",
  reportUrl: null,
};

function report(ok: boolean, problems: number): ICheckReport {
  return {
    ...failedCheckReport(CONTEXT, "x"),
    error: null,
    ok,
    counts: { pages: 3, checks: 3, passed: 3 - problems, problems },
  };
}

test("the endpoint JSON: passing, how many problems, or failed", () => {
  assert.deepEqual(checkBadge(report(true, 0)), {
    schemaVersion: 1,
    label: "nemo check",
    message: "passing",
    color: "brightgreen",
  });
  assert.deepEqual(checkBadge(report(false, 3)), {
    schemaVersion: 1,
    label: "nemo check",
    message: "3 problems",
    color: "red",
  });
  assert.equal(checkBadge(report(false, 1)).message, "1 problem");
  assert.deepEqual(checkBadge(failedCheckReport(CONTEXT, "down")), {
    schemaVersion: 1,
    label: "nemo check",
    message: "failed",
    color: "lightgrey",
  });
  assert.throws(() =>
    checkBadgeSchema.parse({ ...checkBadge(report(true, 0)), color: "pink" })
  );
});

test("the SVG: flat, its own fonts, sized to its words, escaped", () => {
  const svg = badgeSvg(checkBadge(report(false, 3)));
  assert.match(
    svg,
    /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="\d+" height="20"/
  );
  assert.match(svg, /<title>nemo check: 3 problems<\/title>/);
  assert.match(svg, /fill="#e05d44"/);
  assert.match(svg, /font-family="Verdana,Geneva,DejaVu Sans,sans-serif"/);
  assert.doesNotMatch(svg, /@import|<link|href="http|@font-face/);
  const width = Number(svg.match(/width="(\d+)"/)?.[1]);
  assert.equal(width, textWidth("nemo check") + textWidth("3 problems") + 40);
  assert.match(
    badgeSvg({ ...checkBadge(report(true, 0)), message: `<a&"b">` }),
    /&lt;a&amp;&quot;b&quot;&gt;/
  );
  assert.ok(textWidth("passing") < textWidth("3 problems"));
});
