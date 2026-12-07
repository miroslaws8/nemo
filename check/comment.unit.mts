import assert from "node:assert/strict";
import { test } from "node:test";
import { CHECK_COMMENT_MARKER } from "../engine/check/markdown.ts";
import {
  eventPullRequest,
  linkArtifact,
  MARKER,
  postCheckComment,
} from "./comment.mjs";

// The action's comment: the job summary always; on a pull request, one comment updated run after
// run; never a failed job for what GitHub refuses. GitHub is a fake fetch.

const MARKDOWN = `${MARKER}\n### ✅ nemo check: no problems\n`;
const REPOSITORY = "acme/site";
const SHA = "abc123";

interface ICall {
  method: string;
  url: string;
  body: unknown;
}

interface IRoute {
  status?: number;
  json: unknown;
}

function fakeGitHub(routes: Record<string, IRoute>): {
  fetch: typeof fetch;
  calls: ICall[];
} {
  const calls: ICall[] = [];
  const fetchFake = async (
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body =
      typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    const route =
      routes[`${method} ${url.replace("https://api.github.com", "")}`];
    if (route === undefined) {
      return new Response(JSON.stringify({ message: "Not Found" }), {
        status: 404,
      });
    }
    return new Response(JSON.stringify(route.json), {
      status: route.status ?? 200,
    });
  };
  return { fetch: fetchFake, calls };
}

interface IRun {
  env?: Record<string, string | undefined>;
  event?: unknown;
  routes?: Record<string, IRoute>;
  markdown?: string | null;
}

async function run({
  env = {},
  event = {},
  routes = {},
  markdown = MARKDOWN,
}: IRun) {
  const github = fakeGitHub(routes);
  const summary: string[] = [];
  const lines: string[] = [];
  const files: Record<string, string | null> = {
    "/tmp/check.md": markdown,
    "/tmp/event.json": JSON.stringify(event),
  };
  const result = await postCheckComment({
    env: {
      NEMO_MARKDOWN: "/tmp/check.md",
      GITHUB_TOKEN: "token",
      GITHUB_REPOSITORY: REPOSITORY,
      GITHUB_EVENT_PATH: "/tmp/event.json",
      GITHUB_SHA: SHA,
      GITHUB_STEP_SUMMARY: "/tmp/summary.md",
      ...env,
    },
    fetch: github.fetch,
    readFile: (file: string) => files[file] ?? null,
    appendFile: (file: string, text: string) => {
      assert.equal(file, "/tmp/summary.md");
      summary.push(text);
    },
    log: (line: string) => lines.push(line),
  });
  return { result, calls: github.calls, summary, lines };
}

const COMMENTS_ROUTE = `GET /repos/${REPOSITORY}/issues/7/comments?per_page=100&page=1`;

test("a pull request with no comment of ours gets a new one, and the summary has it too", async () => {
  const { result, calls, summary } = await run({
    event: { pull_request: { number: 7 } },
    routes: {
      [COMMENTS_ROUTE]: { json: [{ id: 1, body: "LGTM" }] },
      [`POST /repos/${REPOSITORY}/issues/7/comments`]: {
        status: 201,
        json: { id: 2 },
      },
    },
  });
  assert.deepEqual(result, { comment: "created", pullRequest: 7 });
  assert.deepEqual(summary, [MARKDOWN]);
  const post = calls.at(-1);
  assert.equal(post?.method, "POST");
  assert.deepEqual(post?.body, { body: MARKDOWN });
});

test("the next run updates its comment instead of adding one", async () => {
  const { result, calls } = await run({
    event: { pull_request: { number: 7 } },
    routes: {
      [COMMENTS_ROUTE]: {
        json: [
          { id: 1, body: "LGTM" },
          { id: 5, body: `${MARKER}\nold` },
        ],
      },
      [`PATCH /repos/${REPOSITORY}/issues/comments/5`]: { json: { id: 5 } },
    },
  });
  assert.deepEqual(result, { comment: "updated", pullRequest: 7 });
  assert.deepEqual(
    calls.map((call) => call.method),
    ["GET", "PATCH"]
  );
});

test("a deployment (Vercel's previews) finds its pull request by the deployed commit", async () => {
  const { result, calls } = await run({
    event: { deployment: { sha: "def456" }, deployment_status: {} },
    routes: {
      [`GET /repos/${REPOSITORY}/commits/def456/pulls`]: {
        json: [
          { number: 3, state: "closed" },
          { number: 7, state: "open" },
        ],
      },
      [COMMENTS_ROUTE]: { json: [] },
      [`POST /repos/${REPOSITORY}/issues/7/comments`]: {
        status: 201,
        json: { id: 2 },
      },
    },
  });
  assert.deepEqual(result, { comment: "created", pullRequest: 7 });
  assert.match(calls[0]?.url ?? "", /\/commits\/def456\/pulls$/);
});

test("no pull request: the summary only, and no failure", async () => {
  const { result, summary, lines } = await run({
    event: {},
    routes: { [`GET /repos/${REPOSITORY}/commits/${SHA}/pulls`]: { json: [] } },
  });
  assert.deepEqual(result, { comment: null, pullRequest: null });
  assert.deepEqual(summary, [MARKDOWN]);
  assert.match(lines.join("\n"), /Not a pull request/);
});

test("a token that may not comment warns how to fix it and does not throw", async () => {
  const { result, lines } = await run({
    event: { pull_request: { number: 7 } },
    routes: {
      [COMMENTS_ROUTE]: { json: [] },
      [`POST /repos/${REPOSITORY}/issues/7/comments`]: {
        status: 403,
        json: { message: "Resource not accessible by integration" },
      },
    },
  });
  assert.deepEqual(result, { comment: null, pullRequest: 7 });
  assert.match(
    lines.join("\n"),
    /^::warning::nemo check could not comment on pull request #7 \(403 Resource not accessible by integration\)\. Give the job `permissions: pull-requests: write`/m
  );
});

test("comment: false, or no Markdown: nothing is asked of GitHub", async () => {
  const quiet = await run({
    env: { NEMO_COMMENT: "false" },
    event: { pull_request: { number: 7 } },
  });
  assert.deepEqual(quiet.calls, []);
  assert.deepEqual(quiet.summary, [MARKDOWN]);
  const missing = await run({ markdown: null });
  assert.deepEqual(missing.calls, []);
  assert.deepEqual(missing.summary, []);
  assert.match(
    missing.lines.join("\n"),
    /^::warning::nemo check wrote no Markdown/m
  );
});

test("the marker it looks for is the one nemo check writes", () => {
  assert.equal(MARKER, CHECK_COMMENT_MARKER);
});

test("the pull request: the input, else the event's", () => {
  assert.equal(eventPullRequest({ pull_request: { number: 4 } }, "9"), 9);
  assert.equal(eventPullRequest({ pull_request: { number: 4 } }, ""), 4);
  assert.equal(
    eventPullRequest({ issue: { number: 5, pull_request: {} } }, undefined),
    5
  );
  assert.equal(eventPullRequest({ issue: { number: 5 } }, "x"), null);
});

test("the link to the run's page becomes the artifact's, in the comment and the summary", async () => {
  const runUrl = "https://github.com/acme/site/actions/runs/42";
  const artifact = `${runUrl}/artifacts/9`;
  const markdown = `${MARKER}\n6 of 6 checks passed · [HTML reports](${runUrl})\n`;
  assert.equal(
    linkArtifact(markdown, runUrl, artifact),
    `${MARKER}\n6 of 6 checks passed · [HTML reports](${artifact})\n`
  );
  assert.equal(linkArtifact(markdown, runUrl, ""), markdown);
  const { summary, calls } = await run({
    markdown,
    env: { NEMO_REPORT_URL: runUrl, NEMO_ARTIFACT_URL: artifact },
    event: { pull_request: { number: 7 } },
    routes: {
      [COMMENTS_ROUTE]: { json: [] },
      [`POST /repos/${REPOSITORY}/issues/7/comments`]: {
        status: 201,
        json: { id: 2 },
      },
    },
  });
  assert.match(summary.join(""), /\/artifacts\/9\)/);
  assert.deepEqual(calls.at(-1)?.body, {
    body: `${MARKER}\n6 of 6 checks passed · [HTML reports](${artifact})\n`,
  });
});
