import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { badgeSnippet, publishBadge, pushToDefaultBranch } from "./badge.mjs";

// The action's badge: committed to its own branch through GitHub's git data API on a push to the
// default branch only, the branch made with no history when it is missing; never a failed job.
// GitHub is a fake fetch.

const REPOSITORY = "acme/site";
const GIT = `/repos/${REPOSITORY}/git`;
const BADGE =
  '{"schemaVersion":1,"label":"nemo check","message":"passing","color":"brightgreen"}\n';
const SVG = "<svg/>\n";
const PUSH_TO_MAIN = { repository: { default_branch: "main" } };

interface ICall {
  method: string;
  route: string;
  body: unknown;
}

interface IRoute {
  status?: number;
  json: unknown;
}

async function run({
  env = {},
  event = PUSH_TO_MAIN,
  routes = {},
  svg = SVG,
}: {
  env?: Record<string, string | undefined>;
  event?: unknown;
  routes?: Record<string, IRoute>;
  svg?: string | null;
}) {
  const calls: ICall[] = [];
  const summary: string[] = [];
  const lines: string[] = [];
  const files: Record<string, string | null> = {
    "/tmp/badge.json": BADGE,
    "/tmp/badge.svg": svg,
    "/tmp/event.json": JSON.stringify(event),
  };
  const outcome = await publishBadge({
    env: {
      NEMO_BADGE_JSON: "/tmp/badge.json",
      NEMO_BADGE_SVG: "/tmp/badge.svg",
      NEMO_BADGE_BRANCH: "nemo-badges",
      GITHUB_TOKEN: "token",
      GITHUB_REPOSITORY: REPOSITORY,
      GITHUB_EVENT_NAME: "push",
      GITHUB_REF: "refs/heads/main",
      GITHUB_EVENT_PATH: "/tmp/event.json",
      GITHUB_STEP_SUMMARY: "/tmp/summary.md",
      ...env,
    },
    fetch: async (input: string | URL | Request, init?: RequestInit) => {
      const route = String(input).replace("https://api.github.com", "");
      const method = init?.method ?? "GET";
      calls.push({
        method,
        route,
        body:
          typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      const answer = routes[`${method} ${route}`];
      return answer === undefined
        ? new Response(JSON.stringify({ message: "Not Found" }), {
            status: 404,
          })
        : new Response(JSON.stringify(answer.json), {
            status: answer.status ?? 200,
          });
    },
    readFile: (file: string) => files[file] ?? null,
    appendFile: (_file: string, text: string) => summary.push(text),
    log: (line: string) => lines.push(line),
  });
  return { outcome, calls, summary, lines };
}

// What a tree request sent.
const treeBodySchema = z.object({
  base_tree: z.string().optional(),
  tree: z.array(z.unknown()),
});

const NEW_BRANCH = {
  [`POST ${GIT}/trees`]: { status: 201, json: { sha: "tree1" } },
  [`POST ${GIT}/commits`]: { status: 201, json: { sha: "commit1" } },
  [`POST ${GIT}/refs`]: { status: 201, json: {} },
};

test("a missing branch is made with one commit and no history, holding both files", async () => {
  const { outcome, calls, summary } = await run({ routes: NEW_BRANCH });
  assert.equal(outcome, "created");
  assert.deepEqual(
    calls.map((call) => `${call.method} ${call.route}`),
    [
      `GET ${GIT}/ref/heads/nemo-badges`,
      `POST ${GIT}/trees`,
      `POST ${GIT}/commits`,
      `POST ${GIT}/refs`,
    ]
  );
  assert.deepEqual(calls[1]?.body, {
    tree: [
      { path: "nemo-check.json", mode: "100644", type: "blob", content: BADGE },
      { path: "nemo-check.svg", mode: "100644", type: "blob", content: SVG },
    ],
  });
  assert.deepEqual(calls[2]?.body, {
    message: "nemo check: passing",
    tree: "tree1",
    parents: [],
  });
  assert.deepEqual(calls[3]?.body, {
    ref: "refs/heads/nemo-badges",
    sha: "commit1",
  });
  assert.match(
    summary.join(""),
    /!\[nemo check\]\(https:\/\/img\.shields\.io\/endpoint\?url=https:\/\/raw\.githubusercontent\.com\/acme\/site\/nemo-badges\/nemo-check\.json\)/
  );
});

test("an existing branch gets a commit on top of it; the same badge again, none", async () => {
  const existing = {
    [`GET ${GIT}/ref/heads/nemo-badges`]: {
      json: { object: { sha: "parent" } },
    },
    [`GET ${GIT}/commits/parent`]: { json: { tree: { sha: "old-tree" } } },
    [`POST ${GIT}/commits`]: { status: 201, json: { sha: "commit2" } },
    [`PATCH ${GIT}/refs/heads/nemo-badges`]: { json: {} },
  };
  const changed = await run({
    routes: {
      ...existing,
      [`POST ${GIT}/trees`]: { status: 201, json: { sha: "new-tree" } },
    },
  });
  assert.equal(changed.outcome, "updated");
  const tree = changed.calls.find((call) => call.route === `${GIT}/trees`);
  assert.equal(treeBodySchema.parse(tree?.body).base_tree, "old-tree");
  assert.deepEqual(changed.calls.at(-1), {
    method: "PATCH",
    route: `${GIT}/refs/heads/nemo-badges`,
    body: { sha: "commit2", force: false },
  });
  const same = await run({
    routes: {
      ...existing,
      [`POST ${GIT}/trees`]: { status: 201, json: { sha: "old-tree" } },
    },
  });
  assert.equal(same.outcome, "unchanged");
  assert.ok(!same.calls.some((call) => call.route === `${GIT}/commits`));
});

test("a pull request or another branch leaves the badge alone, asking GitHub nothing", async () => {
  const pr = await run({
    env: { GITHUB_EVENT_NAME: "pull_request", GITHUB_REF: "refs/pull/7/merge" },
  });
  assert.equal(pr.outcome, null);
  assert.deepEqual(pr.calls, []);
  assert.match(
    pr.lines.join("\n"),
    /pushes to the default branch \(main\) only/
  );
  const other = await run({ env: { GITHUB_REF: "refs/heads/feature" } });
  assert.deepEqual(other.calls, []);
  assert.deepEqual(
    pushToDefaultBranch(
      { GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/main" },
      {}
    ),
    {
      ok: false,
      branch: null,
    }
  );
});

test("a token that may not write warns how to fix it; the job goes on", async () => {
  const { outcome, lines, summary } = await run({
    routes: {
      [`POST ${GIT}/trees`]: {
        status: 403,
        json: { message: "Resource not accessible by integration" },
      },
    },
  });
  assert.equal(outcome, null);
  assert.deepEqual(summary, []);
  assert.match(
    lines.join("\n"),
    /^::warning::nemo check could not publish its badge to nemo-badges \(403 Resource not accessible by integration\)\. Give the job `permissions: contents: write`\.$/m
  );
});

test("without --badge-svg only the JSON goes, and the snippet names only shields.io", async () => {
  const { calls, summary } = await run({ routes: NEW_BRANCH, svg: null });
  const tree = calls.find((call) => call.route === `${GIT}/trees`);
  assert.equal(treeBodySchema.parse(tree?.body).tree.length, 1);
  assert.doesNotMatch(summary.join(""), /nemo-check\.svg/);
  assert.match(
    badgeSnippet(REPOSITORY, "b", true),
    /raw\.githubusercontent\.com\/acme\/site\/b\/nemo-check\.svg/
  );
});

test("a branch name that is not one is refused before any request", async () => {
  const { calls, lines } = await run({ env: { NEMO_BADGE_BRANCH: "../main" } });
  assert.deepEqual(calls, []);
  assert.match(lines.join("\n"), /is not a branch name/);
});
