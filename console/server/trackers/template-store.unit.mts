import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { IFiledIssue, IIssueTemplate } from "../../shared/types.ts";
import { IssueLedger } from "./issue-ledger.ts";
import { TemplateStore } from "./template-store.ts";

let stateDir = "";

beforeEach(() => {
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "tracker-state-"));
});

afterEach(() => {
  fs.rmSync(stateDir, { recursive: true, force: true });
});

const TEMPLATE: IIssueTemplate = {
  project: "QA",
  issueType: "Bug",
  fields: { summary: "${failure.title}", description: "${failure.error}" },
  attachScreenshot: true,
};

function filed(overrides: Partial<IFiledIssue>): IFiledIssue {
  return {
    runId: "run-1",
    fingerprint: "qa-0123456789ab",
    tracker: "jira",
    key: "QA-1",
    url: "https://acme.atlassian.net/browse/QA-1",
    action: "created",
    by: "miro",
    at: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

describe("TemplateStore", () => {
  it("a template round-trips", () => {
    const store = new TemplateStore(stateDir);
    store.save("jira", TEMPLATE);
    assert.deepEqual(new TemplateStore(stateDir).get("jira"), TEMPLATE);
    assert.equal(store.get("clickup"), null);
    assert.deepEqual(fs.readdirSync(path.join(stateDir, "trackers")), [
      "jira.json",
    ]);
  });

  it("no template reads as null", () => {
    assert.equal(new TemplateStore(stateDir).get("jira"), null);
  });

  it("a broken template file reads as null", () => {
    fs.mkdirSync(path.join(stateDir, "trackers"));
    fs.writeFileSync(path.join(stateDir, "trackers", "jira.json"), "{nope");
    fs.writeFileSync(
      path.join(stateDir, "trackers", "clickup.json"),
      JSON.stringify({ project: "", issueType: null })
    );
    const store = new TemplateStore(stateDir);
    assert.equal(store.get("jira"), null);
    assert.equal(store.get("clickup"), null);
  });
});

describe("IssueLedger", () => {
  it("the ledger lists a run's issues in order", () => {
    const ledger = new IssueLedger(stateDir);
    ledger.add(filed({ key: "QA-1" }));
    ledger.add(filed({ runId: "run-2", key: "QA-2" }));
    ledger.add(filed({ key: "QA-3", action: "commented" }));
    fs.appendFileSync(path.join(stateDir, "tracker-issues.ndjson"), "junk\n");
    assert.deepEqual(
      ledger.forRun("run-1").map((issue) => issue.key),
      ["QA-1", "QA-3"]
    );
    assert.deepEqual(new IssueLedger(stateDir).forRun("none"), []);
  });

  it("created finds a created issue but not a comment", () => {
    const ledger = new IssueLedger(stateDir);
    ledger.add(filed({ key: "QA-9", action: "commented" }));
    assert.equal(ledger.created("run-1", "qa-0123456789ab", "jira"), null);
    ledger.add(filed({ key: "QA-1" }));
    assert.equal(
      ledger.created("run-1", "qa-0123456789ab", "jira")?.key,
      "QA-1"
    );
    assert.equal(ledger.created("run-1", "qa-0123456789ab", "clickup"), null);
    assert.equal(ledger.created("run-1", "qa-other", "jira"), null);
  });
});
