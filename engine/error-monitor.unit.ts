import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { excuseUiRecords, firstHitSince } from "./error-monitor";
import type { IMonitorRecord } from "./types";

const TOAST: IMonitorRecord = {
  text: "error toast: Something went wrong",
  at: 2000,
  kind: "ui",
};

describe("excuseUiRecords", () => {
  test("drops a toast within the window after a blocked request", () => {
    const result = excuseUiRecords([TOAST], [1000], 3000);
    assert.deepEqual(result.kept, []);
    assert.equal(result.dropped, 1);
  });

  test("keeps a toast after the window", () => {
    const late = { ...TOAST, at: 4500 };
    const result = excuseUiRecords([late], [1000], 3000);
    assert.deepEqual(result.kept, [late]);
    assert.equal(result.dropped, 0);
  });

  test("keeps a toast before the blocked request", () => {
    const early = { ...TOAST, at: 900 };
    assert.deepEqual(excuseUiRecords([early], [1000], 3000).kept, [early]);
  });

  test("never drops an API error or leaving the app", () => {
    const records: IMonitorRecord[] = [
      { text: "500 POST /api/plans", at: 1500, kind: "api" },
      {
        text: "left the app for https://auth.test/login",
        at: 1500,
        kind: "page",
      },
    ];
    assert.deepEqual(excuseUiRecords(records, [1000], 3000).kept, records);
  });
});

describe("firstHitSince", () => {
  test("the time of the first 429 at or after the moment", () => {
    const hits = [
      { request: "GET /a", retryAt: 9000, at: 1000 },
      { request: "GET /b", retryAt: 9000, at: 3000 },
      { request: "GET /c", retryAt: 9000, at: 2500 },
    ];
    assert.equal(firstHitSince(hits, 2000), 2500);
    assert.equal(firstHitSince(hits, 4000), null);
  });
});
