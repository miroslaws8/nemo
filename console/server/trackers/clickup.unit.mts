import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ITracker, ITrackerField } from "../types.ts";
import { clickupTracker } from "./clickup.ts";
import { createTrackers } from "./trackers.ts";

const TOKEN = "pk_12345678_CLICKUPSECRETTOKEN";
const LABEL = "qa-0123456789ab";
const TARGET = { project: "901", issueType: null };
const API = "https://api.clickup.com/api/v2";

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

function clickupWith(answers: Response[]): {
  clickup: ITracker;
  requests: IRecordedRequest[];
} {
  const { fetcher, requests } = fakeFetch(answers);
  const clickup = clickupTracker(
    { jira: null, clickup: { token: TOKEN } },
    fetcher
  );
  assert.ok(clickup !== null);
  return { clickup, requests };
}

function bodyOf(request: IRecordedRequest | undefined): unknown {
  assert.ok(request !== undefined);
  assert.equal(typeof request.body, "string");
  return JSON.parse(String(request.body));
}

function field(
  id: string,
  type: ITrackerField["type"],
  required = false
): ITrackerField {
  return { id, name: id, required, type, options: [] };
}

describe("clickupTracker", () => {
  it("is on only with a token", () => {
    const { fetcher } = fakeFetch([]);
    assert.equal(clickupTracker({ jira: null, clickup: null }, fetcher), null);
    assert.deepEqual(
      [
        ...createTrackers(
          { jira: null, clickup: { token: TOKEN } },
          fetcher
        ).keys(),
      ],
      ["clickup"]
    );
    const { clickup } = clickupWith([]);
    assert.equal(clickup.kind, "clickup");
    assert.equal(clickup.label, "ClickUp");
    assert.equal(clickup.fingerprintField, null);
  });

  it("lists lists as Space / Folder / List", async () => {
    const { clickup, requests } = clickupWith([
      json({ teams: [{ id: "t1", name: "Acme" }] }),
      json({ spaces: [{ id: "s1", name: "Eng" }] }),
      json({
        folders: [
          { id: "f1", name: "QA", lists: [{ id: "901", name: "Bugs" }] },
        ],
      }),
      json({ lists: [{ id: "902", name: "Inbox" }] }),
    ]);
    assert.deepEqual(await clickup.projects(), [
      { id: "901", name: "Eng / QA / Bugs" },
      { id: "902", name: "Eng / Inbox" },
    ]);
    assert.deepEqual(
      requests.map((request) => request.url).sort(),
      [
        `${API}/team`,
        `${API}/team/t1/space?archived=false`,
        `${API}/space/s1/folder?archived=false`,
        `${API}/space/s1/list?archived=false`,
      ].sort()
    );
    assert.equal(requests[0]?.headers.get("authorization"), TOKEN);
    assert.deepEqual(await clickupWith([]).clickup.issueTypes("901"), []);
  });

  it("maps custom fields", async () => {
    const { clickup, requests } = clickupWith([
      json({
        fields: [
          { id: "c-text", name: "Notes", type: "text", required: false },
          { id: "c-short", name: "Short", type: "short_text", required: true },
          {
            id: "c-drop",
            name: "Area",
            type: "drop_down",
            required: false,
            type_config: {
              options: [{ id: "o1", name: "Web", orderindex: 0 }],
            },
          },
          {
            id: "c-labels",
            name: "Browsers",
            type: "labels",
            required: false,
            type_config: { options: [{ id: "l1", label: "Chrome" }] },
          },
          { id: "c-num", name: "Count", type: "number", required: false },
          { id: "c-date", name: "Due", type: "date", required: false },
        ],
      }),
    ]);
    const fields = await clickup.fields(TARGET);
    assert.equal(requests[0]?.url, `${API}/list/901/field`);
    assert.deepEqual(
      fields.slice(0, 5).map(({ id, type, required }) => [id, type, required]),
      [
        ["name", "text", true],
        ["markdown_description", "rich-text", false],
        ["tags", "labels", false],
        ["priority", "option", false],
        ["assignees", "text", false],
      ]
    );
    assert.deepEqual(fields[3]?.options, [
      { id: "1", name: "Urgent" },
      { id: "2", name: "High" },
      { id: "3", name: "Normal" },
      { id: "4", name: "Low" },
    ]);
    const custom = fields.slice(5);
    assert.deepEqual(
      custom.map(({ id, type, required }) => [id, type, required]),
      [
        ["c-text", "text", false],
        ["c-short", "text", true],
        ["c-drop", "option", false],
        ["c-labels", "options", false],
        ["c-num", "number", false],
        ["c-date", "raw", false],
      ]
    );
    assert.deepEqual(custom[2]?.options, [{ id: "o1", name: "Web" }]);
    assert.deepEqual(custom[3]?.options, [{ id: "l1", name: "Chrome" }]);
  });

  it("creates a task with tags plus the fingerprint, priority as a number and custom fields", async () => {
    const { clickup, requests } = clickupWith([
      json({
        id: "86abc",
        custom_id: null,
        url: "https://app.clickup.com/t/86abc",
      }),
    ]);
    const fields = [
      field("name", "text", true),
      field("markdown_description", "rich-text"),
      field("tags", "labels"),
      field("priority", "option"),
      field("assignees", "text"),
      field("c-num", "number"),
      field("c-drop", "option"),
      field("c-labels", "options"),
      field("c-skipped", "text"),
    ];
    const issue = await clickup.create(
      TARGET,
      fields,
      {
        name: " Checkout fails ",
        markdown_description: "# Steps\n- one",
        tags: "bug, qa",
        priority: "2",
        assignees: "11, 12",
        "c-num": "3",
        "c-drop": "o1",
        "c-labels": "l1, l2",
      },
      LABEL
    );
    assert.deepEqual(issue, {
      key: "86abc",
      url: "https://app.clickup.com/t/86abc",
      summary: "Checkout fails",
    });
    const [request] = requests;
    assert.equal(request?.url, `${API}/list/901/task`);
    assert.equal(request?.method, "POST");
    assert.equal(request?.headers.get("authorization"), TOKEN);
    assert.deepEqual(bodyOf(request), {
      name: "Checkout fails",
      markdown_description: "# Steps\n- one",
      tags: ["bug", "qa", LABEL],
      priority: 2,
      assignees: [11, 12],
      custom_fields: [
        { id: "c-num", value: 3 },
        { id: "c-drop", value: "o1" },
        { id: "c-labels", value: ["l1", "l2"] },
      ],
    });
  });

  it("sends only the fields present and always the fingerprint tag", async () => {
    const { clickup, requests } = clickupWith([
      json({ id: "1", url: "https://app.clickup.com/t/1" }),
    ]);
    await clickup.create(
      TARGET,
      [field("name", "text", true)],
      { name: "N" },
      LABEL
    );
    assert.deepEqual(bodyOf(requests[0]), { name: "N", tags: [LABEL] });
  });

  it("rejects a priority that is not a number", async () => {
    const { clickup } = clickupWith([]);
    await assert.rejects(
      clickup.create(
        TARGET,
        [field("name", "text"), field("priority", "option")],
        { name: "N", priority: "high" },
        LABEL
      ),
      /not a number/
    );
  });

  it("finds an open duplicate by tag", async () => {
    const { clickup, requests } = clickupWith([
      json({
        tasks: [
          {
            id: "86abc",
            name: "Checkout fails",
            url: "https://app.clickup.com/t/86abc",
          },
        ],
      }),
      json({ tasks: [] }),
    ]);
    assert.deepEqual(await clickup.findOpen(TARGET, LABEL), {
      key: "86abc",
      url: "https://app.clickup.com/t/86abc",
      summary: "Checkout fails",
    });
    assert.equal(
      requests[0]?.url,
      `${API}/list/901/task?tags%5B%5D=${LABEL}&include_closed=false`
    );
    assert.equal(await clickup.findOpen(TARGET, LABEL), null);
  });

  it("comments on a task", async () => {
    const { clickup, requests } = clickupWith([json({ id: 1 })]);
    await clickup.comment("86/abc", "Seen again");
    assert.equal(requests[0]?.url, `${API}/task/86%2Fabc/comment`);
    assert.deepEqual(bodyOf(requests[0]), {
      comment_text: "Seen again",
      notify_all: false,
    });
  });

  it("attaches as multipart attachment", async () => {
    const { clickup, requests } = clickupWith([json({ id: "a1" })]);
    const bytes = new Uint8Array([137, 80, 78, 71]);
    await clickup.attach("86abc", {
      name: "shot.png",
      bytes,
      type: "image/png",
    });
    const [request] = requests;
    assert.ok(request !== undefined);
    assert.equal(request.url, `${API}/task/86abc/attachment`);
    assert.equal(request.method, "POST");
    assert.equal(request.headers.get("authorization"), TOKEN);
    assert.equal(request.headers.get("content-type"), null);
    assert.ok(request.body instanceof FormData);
    const file = request.body.get("attachment");
    assert.ok(file instanceof File);
    assert.equal(file.name, "shot.png");
    assert.equal(file.type, "image/png");
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
  });

  it("surfaces ClickUp's err as a 502", async () => {
    const { clickup } = clickupWith([
      json({ err: "Team not authorized", ECODE: "OAUTH_023" }, 401),
    ]);
    await assert.rejects(clickup.projects(), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /^ClickUp: 401 Team not authorized/);
      return true;
    });
  });

  it("rejects an answer it does not understand", async () => {
    const { clickup } = clickupWith([json({ teams: "nope" })]);
    await assert.rejects(clickup.projects(), /ClickUp: an answer to the teams/);
  });

  it("never echoes the token in an error", async () => {
    const { clickup } = clickupWith([
      json({ err: `bad token ${TOKEN}`, ECODE: "OAUTH_019" }, 401),
      new Response(`<html>${TOKEN}</html>`, { status: 500 }),
    ]);
    for (const attempt of [
      () => clickup.projects(),
      () => clickup.findOpen(TARGET, LABEL),
    ]) {
      await assert.rejects(attempt(), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.ok(!error.message.includes(TOKEN), error.message);
        return true;
      });
    }
  });
});
