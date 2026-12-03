import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { jsonOfListing } from "./catalog.ts";

describe("reading a test listing", () => {
  it("skips lines the config prints before the JSON", () => {
    const stdout =
      'demo does not allow tier(s) regression — skipped\n{\n  "suites": []\n}\n';
    assert.deepEqual(jsonOfListing(stdout), { suites: [] });
  });

  it("reads plain JSON", () => {
    assert.deepEqual(jsonOfListing('{"suites":[]}'), { suites: [] });
  });
});
