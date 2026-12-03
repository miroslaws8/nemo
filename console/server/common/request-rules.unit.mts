import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RunTokens } from "../ai/run-tokens.ts";
import { aiProxyCaller, isAiProxyPath, shouldAudit } from "./request-rules.ts";

describe("request rules", () => {
  it("a test check stays out of the audit log, a save does not", () => {
    assert.equal(shouldAudit("POST", "/api/tests/check", 200), false);
    assert.equal(shouldAudit("POST", "/api/tests", 200), true);
  });

  it("a model call needs a run's token before its body is read", () => {
    const tokens = new RunTokens();
    const token = tokens.issue("run-1");
    assert.equal(aiProxyCaller(`Bearer ${token}`, tokens), "run-1");
    assert.equal(aiProxyCaller("Bearer guess", tokens), null);
    assert.equal(aiProxyCaller(undefined, tokens), null);
  });

  it("the OpenAI paths are proxy paths: not audited, no Origin needed", () => {
    for (const pathname of [
      "/api/ai/complete",
      "/api/ai/v1/chat/completions",
      "/api/ai/v1/models",
    ]) {
      assert.equal(isAiProxyPath(pathname), true);
      assert.equal(shouldAudit("POST", pathname, 200), false);
    }
    assert.equal(isAiProxyPath("/api/ai/v1/other"), false);
  });
});
