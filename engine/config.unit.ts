import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { parse } from "yaml";
import { e2eConfigSchema } from "./config";
import { environmentExplores } from "./environment";

const CONFIG = `
environments:
  demo:
    base_url: https://example.com
tiers:
  smoke: { read_only: true }
  ai: { explore: true }
profiles:
  smoke:
    tiers: [smoke]
default_profile: smoke
safety: { data_prefix: "[SMOKE] " }
cleanup: { on_pass: delete, on_fail: keep }
error_monitor: { auto_check: true }
sweeper: { older_than: 1d, max_deletes: 5 }
`;

describe("explore settings", () => {
  test("tier explore defaults to false", () => {
    const result = e2eConfigSchema.safeParse(parse(CONFIG));
    assert.ok(result.success, String(result.error));
    assert.equal(result.data.tiers.smoke.explore, false);
    assert.equal(result.data.tiers.ai.explore, true);
  });

  test("environment explores follows ai", () => {
    assert.equal(environmentExplores({ ai: false }), false);
    assert.equal(environmentExplores({}), true);
    assert.equal(environmentExplores({ explore: false }), false);
    assert.equal(environmentExplores({ ai: false, explore: true }), true);
  });
});
