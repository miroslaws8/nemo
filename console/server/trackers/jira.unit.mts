import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ITracker, ITrackerField } from "../types.ts";
import { fitJiraValue, jiraTracker } from "./jira.ts";
import { createTrackers, trackerHttp } from "./trackers.ts";

const SITE = "https://acme.atlassian.net";
const EMAIL = "qa-bot@acme.test";
const TOKEN = "jira-secret-token-0123456789";
const BASIC = Buffer.from(`${EMAIL}:${TOKEN}`).toString("base64");
const LABEL = "qa-0123456789ab";
const TARGET = { project: "QA", issueType: "10001" };

interface IRecordedRequest {
  url: string;
  method: string;
  headers: Headers;
  body: RequestInit["body"];
}

// A fetch that records each request and answers the next canned response.
function fakeFetch(answers: Response[]): {
  fetcher: typeof fetch;
  requests: IRecordedRequest[];
} {
  const requests: IRecordedRequest[] = [];
  const fetcher = async (
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> => {
    requests.push({
      url: String(input),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: init?.body,
    });
    const answer = answers.shift();
    if (answer === undefined) {
      throw new Error(`no canned answer for ${String(input)}`);
    }
    return answer;
  };
  return { fetcher, requests };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function jiraWith(answers: Response[]): {
  jira: ITracker;
  requests: IRecordedRequest[];
} {
  const { fetcher, requests } = fakeFetch(answers);
  const jira = jiraTracker(
    { jira: { url: SITE, email: EMAIL, token: TOKEN }, clickup: null },
    fetcher
  );
  assert.ok(jira !== null);
  return { jira, requests };
}

function bodyOf(request: IRecordedRequest | undefined): unknown {
  assert.ok(request !== undefined);
  assert.equal(typeof request.body, "string");
  return JSON.parse(String(request.body));
}

const CREATEMETA = {
  startAt: 0,
  maxResults: 200,
  total: 10,
  fields: [
    {
      required: true,
      schema: { type: "project", system: "project" },
      name: "Project",
      key: "project",
      fieldId: "project",
    },
    {
      required: true,
      schema: { type: "issuetype", system: "issuetype" },
      name: "Issue Type",
      key: "issuetype",
      fieldId: "issuetype",
    },
    {
      required: true,
      schema: { type: "string", system: "summary" },
      name: "Summary",
      key: "summary",
      fieldId: "summary",
    },
    {
      required: false,
      schema: { type: "string", system: "description" },
      name: "Description",
      key: "description",
      fieldId: "description",
    },
    {
      required: false,
      schema: { type: "array", items: "string", system: "labels" },
      name: "Labels",
      key: "labels",
      fieldId: "labels",
    },
    {
      required: false,
      schema: { type: "priority", system: "priority" },
      name: "Priority",
      key: "priority",
      fieldId: "priority",
      allowedValues: [
        { id: "1", name: "Highest" },
        { id: "3", name: "Medium" },
      ],
    },
    {
      required: false,
      schema: { type: "array", items: "component", system: "components" },
      name: "Components",
      key: "components",
      fieldId: "components",
      allowedValues: [{ id: "10100", name: "Web" }],
    },
    {
      required: false,
      schema: {
        type: "string",
        custom: "com.atlassian.jira.plugin.system.customfieldtypes:textarea",
        customId: 10050,
      },
      name: "Steps to reproduce",
      key: "customfield_10050",
      fieldId: "customfield_10050",
    },
    {
      required: false,
      schema: {
        type: "number",
        custom: "com.atlassian.jira.plugin.system.customfieldtypes:float",
        customId: 10060,
      },
      name: "Story points",
      key: "customfield_10060",
      fieldId: "customfield_10060",
    },
    {
      required: false,
      schema: { type: "user", system: "assignee" },
      name: "Assignee",
      key: "assignee",
      fieldId: "assignee",
    },
  ],
};

const FIELDS: ITrackerField[] = [
  { id: "summary", name: "Summary", required: true, type: "text", options: [] },
  {
    id: "description",
    name: "Description",
    required: false,
    type: "rich-text",
    options: [],
  },
  {
    id: "labels",
    name: "Labels",
    required: false,
    type: "labels",
    options: [],
  },
  {
    id: "priority",
    name: "Priority",
    required: false,
    type: "option",
    options: [
      { id: "1", name: "Highest" },
      { id: "3", name: "Medium" },
    ],
  },
  {
    id: "components",
    name: "Components",
    required: false,
    type: "options",
    options: [{ id: "10100", name: "Web" }],
  },
  {
    id: "customfield_10050",
    name: "Steps to reproduce",
    required: false,
    type: "rich-text",
    options: [],
  },
  {
    id: "customfield_10060",
    name: "Story points",
    required: false,
    type: "number",
    options: [],
  },
  {
    id: "assignee",
    name: "Assignee",
    required: false,
    type: "user",
    options: [],
  },
];

describe("jira tracker", () => {
  it("is not offered without its settings", () => {
    const { fetcher } = fakeFetch([]);
    assert.equal(jiraTracker({ jira: null, clickup: null }, fetcher), null);
    assert.deepEqual(
      [...createTrackers({ jira: null, clickup: null }, fetcher).keys()],
      []
    );
    const trackers = createTrackers(
      { jira: { url: SITE, email: EMAIL, token: TOKEN }, clickup: null },
      fetcher
    );
    assert.deepEqual([...trackers.keys()], ["jira"]);
    assert.equal(trackers.get("jira")?.label, "Jira");
  });

  it("sends basic auth with email and token", async () => {
    const { jira, requests } = jiraWith([
      json({ values: [{ id: "1", key: "QA", name: "Quality" }] }),
    ]);
    assert.deepEqual(await jira.projects(), [{ id: "QA", name: "Quality" }]);
    const [request] = requests;
    assert.ok(request !== undefined);
    assert.equal(
      request.url,
      `${SITE}/rest/api/3/project/search?maxResults=100`
    );
    assert.equal(request.method, "GET");
    assert.equal(request.headers.get("authorization"), `Basic ${BASIC}`);
    assert.equal(request.headers.get("accept"), "application/json");
  });

  it("lists issue types from issueTypes or values", async () => {
    const { jira, requests } = jiraWith([
      json({ issueTypes: [{ id: "10001", name: "Bug" }] }),
      json({ values: [{ id: "10002", name: "Task" }] }),
    ]);
    assert.deepEqual(await jira.issueTypes("QA"), [
      { id: "10001", name: "Bug" },
    ]);
    assert.deepEqual(await jira.issueTypes("QA"), [
      { id: "10002", name: "Task" },
    ]);
    assert.equal(
      requests[0]?.url,
      `${SITE}/rest/api/3/issue/createmeta/QA/issuetypes`
    );
  });

  it("maps createmeta fields to field types", async () => {
    const { jira, requests } = jiraWith([json(CREATEMETA)]);
    assert.deepEqual(await jira.fields(TARGET), FIELDS);
    assert.equal(
      requests[0]?.url,
      `${SITE}/rest/api/3/issue/createmeta/QA/issuetypes/10001?maxResults=200`
    );
  });

  it("a required field with a default is not required", async () => {
    const { jira } = jiraWith([
      json({
        fields: [
          {
            required: true,
            hasDefaultValue: true,
            schema: { type: "user", system: "reporter" },
            name: "Reporter",
            key: "reporter",
            fieldId: "reporter",
          },
          {
            required: false,
            hasDefaultValue: true,
            schema: { type: "priority", system: "priority" },
            name: "Priority",
            key: "priority",
            fieldId: "priority",
            allowedValues: [{ id: "3", name: "Medium" }],
          },
          {
            required: true,
            hasDefaultValue: false,
            schema: { type: "string", system: "summary" },
            name: "Summary",
            key: "summary",
            fieldId: "summary",
          },
        ],
      }),
    ]);
    const fields = await jira.fields(TARGET);
    assert.deepEqual(
      fields.map(({ id, required }) => ({ id, required })),
      [
        { id: "reporter", required: false },
        { id: "priority", required: false },
        { id: "summary", required: true },
      ]
    );
  });

  it("environment is rich text", async () => {
    const { jira } = jiraWith([
      json({
        fields: [
          {
            required: false,
            schema: { type: "string", system: "environment" },
            name: "Environment",
            key: "environment",
            fieldId: "environment",
          },
        ],
      }),
    ]);
    assert.deepEqual(await jira.fields(TARGET), [
      {
        id: "environment",
        name: "Environment",
        required: false,
        type: "rich-text",
        options: [],
      },
    ]);
  });

  it("creates an issue with ADF description, labels plus the fingerprint, priority by id", async () => {
    const { jira, requests } = jiraWith([
      json(
        { id: "20001", key: "QA-7", self: `${SITE}/rest/api/3/issue/20001` },
        201
      ),
    ]);
    const issue = await jira.create(
      TARGET,
      FIELDS,
      {
        summary: "Create quiz fails on staging",
        description: "**Error**\n\n- step one",
        labels: "qa, flaky ,",
        priority: "3",
        components: "10100",
        customfield_10060: "3",
        assignee: "acc-42",
      },
      LABEL
    );
    assert.deepEqual(issue, {
      key: "QA-7",
      url: `${SITE}/browse/QA-7`,
      summary: "Create quiz fails on staging",
    });
    const [request] = requests;
    assert.equal(request?.url, `${SITE}/rest/api/3/issue`);
    assert.equal(request?.method, "POST");
    assert.equal(request?.headers.get("content-type"), "application/json");
    assert.deepEqual(bodyOf(request), {
      fields: {
        project: { key: "QA" },
        issuetype: { id: "10001" },
        summary: "Create quiz fails on staging",
        description: {
          type: "doc",
          version: 1,
          content: [
            {
              type: "paragraph",
              content: [
                { type: "text", text: "Error", marks: [{ type: "strong" }] },
              ],
            },
            {
              type: "bulletList",
              content: [
                {
                  type: "listItem",
                  content: [
                    {
                      type: "paragraph",
                      content: [{ type: "text", text: "step one" }],
                    },
                  ],
                },
              ],
            },
          ],
        },
        labels: ["qa", "flaky", LABEL],
        priority: { id: "3" },
        components: [{ id: "10100" }],
        customfield_10060: 3,
        assignee: { accountId: "acc-42" },
      },
    });
  });

  it("leaves empty fields out", async () => {
    const { jira, requests } = jiraWith([
      json({ id: "20002", key: "QA-8", self: "x" }, 201),
    ]);
    await jira.create(
      TARGET,
      FIELDS,
      { summary: "Only a summary", description: "  ", priority: "" },
      LABEL
    );
    assert.deepEqual(bodyOf(requests[0]), {
      fields: {
        project: { key: "QA" },
        issuetype: { id: "10001" },
        summary: "Only a summary",
        labels: [LABEL],
      },
    });
  });

  it("sends a long summary on one line, cut to 255 characters with …", async () => {
    const { jira, requests } = jiraWith([
      json({ id: "20004", key: "QA-10", self: "x" }, 201),
    ]);
    const long = `Create quiz fails\r\n  on staging\n${"y".repeat(400)}`;
    const issue = await jira.create(TARGET, FIELDS, { summary: long }, LABEL);
    const sent = `Create quiz fails on staging ${"y".repeat(225)}…`;
    assert.equal(sent.length, 255);
    assert.deepEqual(bodyOf(requests[0]), {
      fields: {
        project: { key: "QA" },
        issuetype: { id: "10001" },
        summary: sent,
        labels: [LABEL],
      },
    });
    assert.equal(issue.summary, sent);
  });

  it("fits only the summary, and a fitted summary stays as it is", () => {
    assert.equal(fitJiraValue("summary", "one\ntwo\r\nthree"), "one two three");
    assert.equal(fitJiraValue("summary", "z".repeat(255)), "z".repeat(255));
    const cut = fitJiraValue("summary", "z".repeat(256));
    assert.equal(cut, `${"z".repeat(254)}…`);
    assert.equal(fitJiraValue("summary", cut), cut);
    assert.equal(fitJiraValue("description", "a\nb"), "a\nb");
    const long = "w".repeat(300);
    assert.equal(fitJiraValue("customfield_10050", long), long);
  });

  it("never cuts a character in half", () => {
    // 🐞 is two UTF-16 units: the cut at 254 falls between them.
    const cut = fitJiraValue(
      "summary",
      `${"a".repeat(253)}🐞${"b".repeat(10)}`
    );
    assert.equal(cut, `${"a".repeat(253)}…`);
  });

  it("sends the fingerprint in labels when the type has no labels field", async () => {
    const { jira, requests } = jiraWith([
      json({ id: "20003", key: "QA-9", self: "x" }, 201),
    ]);
    const summaryOnly = FIELDS.filter((field) => field.id === "summary");
    await jira.create(TARGET, summaryOnly, { summary: "S" }, LABEL);
    assert.deepEqual(bodyOf(requests[0]), {
      fields: {
        project: { key: "QA" },
        issuetype: { id: "10001" },
        summary: "S",
        labels: [LABEL],
      },
    });
  });

  it("refuses a number field whose text is not a number", async () => {
    const { jira, requests } = jiraWith([]);
    await assert.rejects(
      jira.create(
        TARGET,
        FIELDS,
        { summary: "S", customfield_10060: "many" },
        LABEL
      ),
      (error: unknown) =>
        error instanceof Error &&
        "status" in error &&
        error.status === 400 &&
        error.message.includes("Story points")
    );
    assert.equal(requests.length, 0);
  });

  it("finds an open duplicate by label in the project", async () => {
    const { jira, requests } = jiraWith([
      json({
        issues: [{ id: "20001", key: "QA-7", fields: { summary: "Broken" } }],
      }),
      json({ issues: [] }),
    ]);
    assert.deepEqual(await jira.findOpen(TARGET, LABEL), {
      key: "QA-7",
      url: `${SITE}/browse/QA-7`,
      summary: "Broken",
    });
    const [request] = requests;
    assert.equal(request?.url, `${SITE}/rest/api/3/search/jql`);
    assert.equal(request?.method, "POST");
    assert.deepEqual(bodyOf(request), {
      jql: `project = "QA" AND labels = "${LABEL}" AND statusCategory != Done ORDER BY created DESC`,
      maxResults: 1,
      fields: ["summary"],
    });
    assert.equal(await jira.findOpen(TARGET, LABEL), null);
  });

  it("comments in ADF", async () => {
    const { jira, requests } = jiraWith([json({ id: "1" }, 201)]);
    await jira.comment("QA-7", "Seen again on **prod**");
    assert.equal(requests[0]?.url, `${SITE}/rest/api/3/issue/QA-7/comment`);
    assert.deepEqual(bodyOf(requests[0]), {
      body: {
        type: "doc",
        version: 1,
        content: [
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Seen again on " },
              { type: "text", text: "prod", marks: [{ type: "strong" }] },
            ],
          },
        ],
      },
    });
  });

  it("attaches with no-check header and a file part", async () => {
    const { jira, requests } = jiraWith([json([{ id: "30001" }])]);
    const bytes = new Uint8Array([137, 80, 78, 71]);
    await jira.attach("QA-7", { name: "shot.png", bytes, type: "image/png" });
    const [request] = requests;
    assert.ok(request !== undefined);
    assert.equal(request.url, `${SITE}/rest/api/3/issue/QA-7/attachments`);
    assert.equal(request.method, "POST");
    assert.equal(request.headers.get("x-atlassian-token"), "no-check");
    assert.equal(request.headers.get("authorization"), `Basic ${BASIC}`);
    assert.equal(request.headers.get("content-type"), null);
    assert.ok(request.body instanceof FormData);
    const file = request.body.get("file");
    assert.ok(file instanceof File);
    assert.equal(file.name, "shot.png");
    assert.equal(file.type, "image/png");
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
  });

  it("turns a 400 into a 502 with Jira's errorMessages", async () => {
    const { jira } = jiraWith([
      json(
        {
          errorMessages: ["Field 'x' is required"],
          errors: { summary: "You must specify a summary of the issue." },
        },
        400
      ),
    ]);
    await assert.rejects(
      jira.create(TARGET, FIELDS, { summary: "S" }, LABEL),
      (error: unknown) =>
        error instanceof Error &&
        "status" in error &&
        error.status === 502 &&
        error.message.startsWith("Jira: 400 ") &&
        error.message.includes("Field 'x' is required") &&
        error.message.includes("summary: You must specify a summary")
    );
  });

  it("never echoes the token in an error", async () => {
    const { jira } = jiraWith([
      json(
        {
          errorMessages: [
            `bad credentials ${TOKEN} for ${EMAIL} (Basic ${BASIC})`,
          ],
        },
        401
      ),
    ]);
    await assert.rejects(jira.projects(), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok(error.message.startsWith("Jira: 401 "), error.message);
      for (const secret of [TOKEN, EMAIL, BASIC]) {
        assert.ok(!error.message.includes(secret), error.message);
      }
      return true;
    });
  });

  it("never echoes the token when the request itself fails", async () => {
    const fetcher = async (): Promise<Response> => {
      throw new Error(`connect failed for ${EMAIL}:${TOKEN}`);
    };
    const jira = jiraTracker(
      { jira: { url: SITE, email: EMAIL, token: TOKEN }, clickup: null },
      fetcher
    );
    assert.ok(jira !== null);
    await assert.rejects(jira.projects(), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok("status" in error && error.status === 502);
      for (const secret of [TOKEN, EMAIL]) {
        assert.ok(!error.message.includes(secret), error.message);
      }
      return true;
    });
  });

  it("never leaves part of the token where a long error body is cut", async () => {
    const padding = "x".repeat(295);
    const { jira } = jiraWith([
      new Response(`${padding} ${TOKEN} and more`, { status: 500 }),
    ]);
    await assert.rejects(jira.projects(), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok(!error.message.includes(TOKEN.slice(0, 4)), error.message);
      return true;
    });
  });

  it("surfaces a non-JSON error body", async () => {
    const { jira } = jiraWith([
      new Response("<html>Service Unavailable</html>", { status: 503 }),
    ]);
    await assert.rejects(
      jira.projects(),
      (error: unknown) =>
        error instanceof Error &&
        error.message.startsWith("Jira: 503 ") &&
        error.message.includes("Service Unavailable")
    );
  });

  it("times out", async () => {
    const neverAnswers = (): Promise<Response> => new Promise(() => {});
    // Keeps the event loop alive while the request waits on its timeout.
    const keepAlive = setTimeout(() => {}, 5000);
    const started = Date.now();
    try {
      await assert.rejects(
        trackerHttp(neverAnswers, {
          label: "Jira",
          method: "GET",
          url: `${SITE}/rest/api/3/project/search`,
          headers: {},
          secrets: [],
          describeError: () => null,
          timeoutMs: 50,
        }),
        (error: unknown) =>
          error instanceof Error &&
          "status" in error &&
          error.status === 502 &&
          error.message.startsWith("Jira: ")
      );
    } finally {
      clearTimeout(keepAlive);
    }
    assert.ok(Date.now() - started < 2000);
  });
});
