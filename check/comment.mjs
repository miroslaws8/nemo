// node comment.mjs: the GitHub Action's comment (check/action.yml). It reads the Markdown
// `nemo check --markdown` wrote, adds it to the job's summary and, on a pull request, posts it as
// a comment, or updates the comment an earlier run posted (found by its marker). Plain Node, no
// packages: it runs from the action's folder, where nothing is installed.
//
// The pull request is the event's (pull_request), else the one whose branch has the deployed
// commit (deployment_status, e.g. Vercel's previews: GitHub's commits/<sha>/pulls), else
// NEMO_PULL_REQUEST. With none, or a token that may not comment (a fork's pull request, no
// `pull-requests: write`), the summary is the outcome: it warns and never fails the job.
//
// Environment: NEMO_MARKDOWN (the file), NEMO_COMMENT ("false": summary only), NEMO_PULL_REQUEST
// (optional), NEMO_REPORT_URL and NEMO_ARTIFACT_URL (the Markdown's link to the run's page becomes
// a link to the reports' artifact, uploaded after the Markdown was written), GITHUB_TOKEN, and what Actions sets: GITHUB_REPOSITORY, GITHUB_API_URL,
// GITHUB_EVENT_PATH, GITHUB_SHA, GITHUB_STEP_SUMMARY.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Marks nemo check's comment (engine/check/markdown.ts writes it first). */
export const MARKER = "<!-- nemo-check -->";

const API_URL = "https://api.github.com";
const PER_PAGE = 100;
// Comments looked through for the marker: 20 pages of 100.
const MAX_PAGES = 20;

class GitHubError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(`${status} ${message}`);
    this.status = status;
  }
}

/**
 * The GitHub REST API with a token.
 * @param {{ fetch: typeof fetch, apiUrl: string, token: string }} options
 */
function githubApi({ fetch, apiUrl, token }) {
  /**
   * @param {string} method
   * @param {string} route
   * @param {unknown} [body]
   * @returns {Promise<any>}
   */
  return async function request(method, route, body) {
    const response = await fetch(`${apiUrl}${route}`, {
      method,
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "nemo-check-action",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
      let message = response.statusText;
      try {
        const answer = await response.json();
        if (answer && typeof answer.message === "string") {
          message = answer.message;
        }
      } catch {
        // No JSON: the status says enough.
      }
      throw new GitHubError(response.status, message);
    }
    return response.status === 204 ? null : response.json();
  };
}

/**
 * The event's payload, or {} (run outside Actions, or no file).
 * @param {(file: string) => string | null} readFile
 * @param {string | undefined} eventPath
 * @returns {Record<string, any>}
 */
function readEvent(readFile, eventPath) {
  if (!eventPath) {
    return {};
  }
  try {
    const text = readFile(eventPath);
    return text === null ? {} : JSON.parse(text);
  } catch {
    return {};
  }
}

/**
 * The pull request's number the event names, if it names one.
 * @param {Record<string, any>} event
 * @param {string | undefined} given
 * @returns {number | null}
 */
export function eventPullRequest(event, given) {
  const number = Number(given);
  if (given && Number.isInteger(number) && number > 0) {
    return number;
  }
  if (typeof event.pull_request?.number === "number") {
    return event.pull_request.number;
  }
  if (event.issue?.pull_request && typeof event.issue.number === "number") {
    return event.issue.number;
  }
  return null;
}

/**
 * The commit the event deployed or ran on: a deployment's, else the workflow's.
 * @param {Record<string, any>} event
 * @param {string | undefined} sha
 * @returns {string | null}
 */
function eventCommit(event, sha) {
  const deployed = event.deployment?.sha ?? event.workflow_run?.head_sha;
  return typeof deployed === "string" && deployed !== ""
    ? deployed
    : sha || null;
}

/**
 * An open pull request with this commit, if there is one.
 * @param {(method: string, route: string, body?: unknown) => Promise<any>} request
 * @param {string} repository
 * @param {string} commit
 * @returns {Promise<number | null>}
 */
async function commitPullRequest(request, repository, commit) {
  const pulls = await request(
    "GET",
    `/repos/${repository}/commits/${commit}/pulls`
  );
  if (!Array.isArray(pulls)) {
    return null;
  }
  const open = pulls.find((pull) => pull?.state === "open") ?? null;
  return typeof open?.number === "number" ? open.number : null;
}

/**
 * The id of the comment an earlier run posted on this pull request, if there is one.
 * @param {(method: string, route: string, body?: unknown) => Promise<any>} request
 * @param {string} repository
 * @param {number} pullRequest
 * @returns {Promise<number | null>}
 */
async function previousComment(request, repository, pullRequest) {
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const comments = await request(
      "GET",
      `/repos/${repository}/issues/${pullRequest}/comments?per_page=${PER_PAGE}&page=${page}`
    );
    if (!Array.isArray(comments)) {
      return null;
    }
    const found = comments.find(
      (comment) =>
        typeof comment?.body === "string" && comment.body.includes(MARKER)
    );
    if (found && typeof found.id === "number") {
      return found.id;
    }
    if (comments.length < PER_PAGE) {
      return null;
    }
  }
  return null;
}

/**
 * The Markdown with its link to `from` (the run's page) pointing at `to` (the artifact) instead.
 * @param {string} markdown
 * @param {string | undefined} from
 * @param {string | undefined} to
 * @returns {string}
 */
export function linkArtifact(markdown, from, to) {
  if (!from || !to) {
    return markdown;
  }
  return markdown.split(`](${from})`).join(`](${to})`);
}

/**
 * Posts nemo check's Markdown: the job summary always, the pull request's comment when there is
 * one. Never throws for what GitHub refuses: it says why and how to fix it.
 * @param {{
 *   env: Record<string, string | undefined>,
 *   fetch: typeof fetch,
 *   readFile: (file: string) => string | null,
 *   appendFile: (file: string, text: string) => void,
 *   log: (line: string) => void,
 * }} io
 * @returns {Promise<{ comment: "created" | "updated" | null, pullRequest: number | null }>}
 */
export async function postCheckComment({
  env,
  fetch,
  readFile,
  appendFile,
  log,
}) {
  const none = { comment: null, pullRequest: null };
  const markdownFile = env.NEMO_MARKDOWN;
  const written = markdownFile ? readFile(markdownFile) : null;
  if (written === null) {
    log(
      "::warning::nemo check wrote no Markdown (it did not finish): nothing to comment, see the log of its step"
    );
    return none;
  }
  const body = linkArtifact(
    written,
    env.NEMO_REPORT_URL,
    env.NEMO_ARTIFACT_URL
  );
  if (env.GITHUB_STEP_SUMMARY) {
    appendFile(env.GITHUB_STEP_SUMMARY, `${body.trimEnd()}\n`);
  }
  if (env.NEMO_COMMENT === "false") {
    return none;
  }
  const repository = env.GITHUB_REPOSITORY;
  const token = env.GITHUB_TOKEN;
  if (!repository || !token) {
    log(
      "No GITHUB_REPOSITORY or token: the outcome is in the job summary only."
    );
    return none;
  }
  const request = githubApi({
    fetch,
    apiUrl: env.GITHUB_API_URL || API_URL,
    token,
  });
  const event = readEvent(readFile, env.GITHUB_EVENT_PATH);
  let pullRequest = null;
  try {
    pullRequest = eventPullRequest(event, env.NEMO_PULL_REQUEST);
    const commit = eventCommit(event, env.GITHUB_SHA);
    if (pullRequest === null && commit !== null) {
      pullRequest = await commitPullRequest(request, repository, commit);
    }
    if (pullRequest === null) {
      log("Not a pull request: the outcome is in the job summary.");
      return none;
    }
    const existing = await previousComment(request, repository, pullRequest);
    if (existing === null) {
      await request(
        "POST",
        `/repos/${repository}/issues/${pullRequest}/comments`,
        {
          body,
        }
      );
      log(`Commented on pull request #${pullRequest}.`);
      return { comment: "created", pullRequest };
    }
    await request("PATCH", `/repos/${repository}/issues/comments/${existing}`, {
      body,
    });
    log(`Updated the comment on pull request #${pullRequest}.`);
    return { comment: "updated", pullRequest };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const hint =
      error instanceof GitHubError &&
      (error.status === 403 || error.status === 404)
        ? " Give the job `permissions: pull-requests: write` (a fork's pull request gets a read-only token)."
        : "";
    log(
      `::warning::nemo check could not comment${
        pullRequest === null ? "" : ` on pull request #${pullRequest}`
      } (${reason}).${hint} The outcome is in the job summary.`
    );
    return { comment: null, pullRequest };
  }
}

function readFileOrNull(/** @type {string} */ file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/**
 * Whether Node runs this file itself (`node comment.mjs`), not a test importing it: both paths
 * resolved, as a runner's work folder may be a symlink.
 * @param {string | undefined} script
 */
function isMain(script) {
  if (!script) {
    return false;
  }
  try {
    return (
      fs.realpathSync(path.resolve(script)) ===
      fs.realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
}

if (isMain(process.argv[1])) {
  postCheckComment({
    env: process.env,
    fetch: globalThis.fetch,
    readFile: readFileOrNull,
    appendFile: (file, text) => fs.appendFileSync(file, text),
    log: (line) => console.log(line),
  }).catch((error) => {
    console.log(
      `::warning::nemo check's comment: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  });
}
