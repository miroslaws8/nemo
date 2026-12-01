import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { settingsSchema, trackersSetup } from "../config.ts";

// The values the console reads from its environment, checked by the real schema.
function valuesOf(
  settings: Record<string, string>
): Parameters<typeof trackersSetup>[0] {
  return settingsSchema.parse(settings);
}

const TOKEN = "jira-secret-token-0123456789";

describe("trackersSetup", () => {
  it("no tracker settings: both null and no problems", () => {
    assert.deepEqual(trackersSetup(valuesOf({})), {
      problems: [],
      trackers: { jira: null, clickup: null },
    });
  });

  it("all three Jira settings: jira set", () => {
    const { problems, trackers } = trackersSetup(
      valuesOf({
        QA_CONSOLE_JIRA_URL: "https://acme.atlassian.net/",
        QA_CONSOLE_JIRA_EMAIL: "qa@acme.test",
        QA_CONSOLE_JIRA_TOKEN: TOKEN,
      })
    );
    assert.deepEqual(problems, []);
    assert.deepEqual(trackers.jira, {
      url: "https://acme.atlassian.net",
      email: "qa@acme.test",
      token: TOKEN,
    });
    assert.equal(trackers.clickup, null);
  });

  it("Jira URL without its token is a problem naming QA_CONSOLE_JIRA_TOKEN", () => {
    const { problems, trackers } = trackersSetup(
      valuesOf({
        QA_CONSOLE_JIRA_URL: "https://acme.atlassian.net",
        QA_CONSOLE_JIRA_EMAIL: "qa@acme.test",
      })
    );
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /QA_CONSOLE_JIRA_TOKEN/);
    assert.equal(trackers.jira, null);
  });

  it("a Jira URL that is not https is a problem, and never shows the token", () => {
    const { problems, trackers } = trackersSetup(
      valuesOf({
        QA_CONSOLE_JIRA_URL: "http://jira.acme.test",
        QA_CONSOLE_JIRA_EMAIL: "qa@acme.test",
        QA_CONSOLE_JIRA_TOKEN: TOKEN,
      })
    );
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /QA_CONSOLE_JIRA_URL/);
    assert.ok(!problems.join("\n").includes(TOKEN));
    assert.equal(trackers.jira, null);
  });

  it("plain http is fine for a loopback Jira", () => {
    const { problems, trackers } = trackersSetup(
      valuesOf({
        QA_CONSOLE_JIRA_URL: "http://127.0.0.1:8080",
        QA_CONSOLE_JIRA_EMAIL: "qa@acme.test",
        QA_CONSOLE_JIRA_TOKEN: TOKEN,
      })
    );
    assert.deepEqual(problems, []);
    assert.equal(trackers.jira?.url, "http://127.0.0.1:8080");
  });

  it("ClickUp token alone: clickup set", () => {
    const { problems, trackers } = trackersSetup(
      valuesOf({ QA_CONSOLE_CLICKUP_TOKEN: "pk_0123456789abcdef" })
    );
    assert.deepEqual(problems, []);
    assert.deepEqual(trackers.clickup, { token: "pk_0123456789abcdef" });
    assert.equal(trackers.jira, null);
  });

  it("a too-short token fails the schema without echoing it", () => {
    const result = settingsSchema.safeParse({
      QA_CONSOLE_CLICKUP_TOKEN: "abc",
    });
    assert.equal(result.success, false);
    assert.ok(!JSON.stringify(result.error?.issues).includes('"abc"'));
  });
});
