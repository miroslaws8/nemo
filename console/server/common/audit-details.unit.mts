import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { auditDetail } from "./audit-details.ts";

describe("auditDetail", () => {
  it("keeps issue text out of the audit", () => {
    const issue = {
      runId: "r1",
      fingerprint: "qa-0123456789ab",
      values: { summary: "Login fails", description: "secret steps" },
      attachScreenshot: true,
      commentOn: null,
    };
    assert.deepEqual(auditDetail("/api/trackers/jira/issues", issue), {
      runId: "r1",
      fingerprint: "qa-0123456789ab",
      commentOn: null,
    });

    const template = {
      project: "EDU",
      issueType: "10001",
      fields: { summary: "${title} on ${env}" },
      attachScreenshot: true,
    };
    assert.deepEqual(auditDetail("/api/trackers/jira/template", template), {
      project: "EDU",
      issueType: "10001",
    });

    const draft = {
      runId: "r1",
      fingerprint: "qa-0123456789ab",
      template,
    };
    assert.deepEqual(auditDetail("/api/trackers/clickup/draft", draft), {
      runId: "r1",
      fingerprint: "qa-0123456789ab",
    });
    // The routes take any case; so does the audit.
    assert.deepEqual(auditDetail("/API/Trackers/jira/issues", issue), {
      runId: "r1",
      fingerprint: "qa-0123456789ab",
      commentOn: null,
    });
  });

  it("keeps only text or null under a kept name", () => {
    assert.deepEqual(
      auditDetail("/api/trackers/jira/issues", {
        runId: { summary: "nested text" },
        fingerprint: ["qa-1"],
        commentOn: "EDU-8",
      }),
      { commentOn: "EDU-8" }
    );
  });

  it("records nothing of a body that is not an object", () => {
    assert.deepEqual(auditDetail("/api/trackers/jira/issues", "free text"), {});
    assert.deepEqual(auditDetail("/api/trackers/jira/issues", null), {});
    assert.deepEqual(auditDetail("/api/trackers/jira/issues", ["a"]), {});
  });

  it("records the whole body elsewhere", () => {
    const body = { env: "staging", profile: "smoke" };
    assert.equal(auditDetail("/api/runs", body), body);
  });

  it("keeps a recording's environment and start page, never its input", () => {
    assert.deepEqual(
      auditDetail("/api/recordings", { env: "staging", path: "/x" }),
      { env: "staging", path: "/x" }
    );
    assert.deepEqual(
      auditDetail("/api/recordings/rec-0123456789ab/input", {
        events: [{ type: "text", text: "s3cret" }],
      }),
      {}
    );
  });
});
