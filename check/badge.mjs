// node badge.mjs: the GitHub Action's badge (check/action.yml, `badge: true`). On a push to the
// repository's default branch it commits the badge nemo check wrote (`--badge`, `--badge-svg`) to
// a branch of its own (`badge-branch`, made with no history when it is missing) through GitHub's
// git data API: no checkout, no git. Then the job summary shows the README line. Plain Node, no
// packages. Any other event leaves the branch alone; a token that may not write (no
// `contents: write`) is a warning, never a failed job. Commits made with the job's token start no
// workflow.
//
// Environment: NEMO_BADGE_JSON and NEMO_BADGE_SVG (the files), NEMO_BADGE_BRANCH, GITHUB_TOKEN,
// and what Actions sets: GITHUB_REPOSITORY, GITHUB_API_URL, GITHUB_EVENT_NAME, GITHUB_REF,
// GITHUB_EVENT_PATH, GITHUB_STEP_SUMMARY.

import {
  API_URL,
  GitHubError,
  githubApi,
  isMain,
  readEvent,
  runMain,
} from "./github.mjs";

const BRANCH_NAME = /^(?!\/)(?!.*\.\.)(?!.*\/$)[A-Za-z0-9._/-]+$/;
/** The files on the badge branch. */
export const BADGE_FILES = { json: "nemo-check.json", svg: "nemo-check.svg" };

/**
 * The lines the job summary gets: how to show the badge in a README.
 * @param {string} repository owner/name
 * @param {string} branch
 * @param {boolean} withSvg
 * @returns {string}
 */
export function badgeSnippet(repository, branch, withSvg) {
  const raw = `https://raw.githubusercontent.com/${repository}/${branch}`;
  return [
    "### nemo check badge",
    "",
    "Add it to your README:",
    "",
    "```markdown",
    `![nemo check](https://img.shields.io/endpoint?url=${raw}/${BADGE_FILES.json})`,
    "```",
    ...(withSvg
      ? [
          "",
          "or, without shields.io:",
          "",
          "```markdown",
          `![nemo check](${raw}/${BADGE_FILES.svg})`,
          "```",
        ]
      : []),
    "",
  ].join("\n");
}

/**
 * Whether this run is a push to the repository's default branch.
 * @param {Record<string, string | undefined>} env
 * @param {Record<string, any>} event
 * @returns {{ ok: boolean, branch: string | null }}
 */
export function pushToDefaultBranch(env, event) {
  const branch =
    typeof event.repository?.default_branch === "string"
      ? event.repository.default_branch
      : null;
  return {
    ok:
      env.GITHUB_EVENT_NAME === "push" &&
      branch !== null &&
      env.GITHUB_REF === `refs/heads/${branch}`,
    branch,
  };
}

/**
 * Commits `files` to `branch`: on top of it, or as its first commit when it does not exist.
 * @param {(method: string, route: string, body?: unknown) => Promise<any>} request
 * @param {string} repository
 * @param {string} branch
 * @param {{ path: string, content: string }[]} files
 * @param {string} message
 * @returns {Promise<"created" | "updated" | "unchanged">}
 */
async function commitFiles(request, repository, branch, files, message) {
  const git = `/repos/${repository}/git`;
  const entries = files.map((file) => ({
    path: file.path,
    mode: "100644",
    type: "blob",
    content: file.content,
  }));
  let parent = null;
  try {
    const ref = await request("GET", `${git}/ref/heads/${branch}`);
    parent = ref.object.sha;
  } catch (error) {
    if (!(error instanceof GitHubError && error.status === 404)) {
      throw error;
    }
  }
  if (parent === null) {
    const tree = await request("POST", `${git}/trees`, { tree: entries });
    const commit = await request("POST", `${git}/commits`, {
      message,
      tree: tree.sha,
      parents: [],
    });
    await request("POST", `${git}/refs`, {
      ref: `refs/heads/${branch}`,
      sha: commit.sha,
    });
    return "created";
  }
  const base = await request("GET", `${git}/commits/${parent}`);
  const tree = await request("POST", `${git}/trees`, {
    base_tree: base.tree.sha,
    tree: entries,
  });
  if (tree.sha === base.tree.sha) {
    return "unchanged";
  }
  const commit = await request("POST", `${git}/commits`, {
    message,
    tree: tree.sha,
    parents: [parent],
  });
  await request("PATCH", `${git}/refs/heads/${branch}`, {
    sha: commit.sha,
    force: false,
  });
  return "updated";
}

/**
 * Publishes the badge on a push to the default branch. Never throws for what GitHub refuses.
 * @param {{
 *   env: Record<string, string | undefined>,
 *   fetch: typeof fetch,
 *   readFile: (file: string) => string | null,
 *   appendFile: (file: string, text: string) => void,
 *   log: (line: string) => void,
 * }} io
 * @returns {Promise<"created" | "updated" | "unchanged" | null>}
 */
export async function publishBadge({ env, fetch, readFile, appendFile, log }) {
  const json = env.NEMO_BADGE_JSON ? readFile(env.NEMO_BADGE_JSON) : null;
  const svg = env.NEMO_BADGE_SVG ? readFile(env.NEMO_BADGE_SVG) : null;
  if (json === null) {
    log(
      "::warning::nemo check wrote no badge (it did not finish): nothing to publish"
    );
    return null;
  }
  const event = readEvent(readFile, env.GITHUB_EVENT_PATH);
  const push = pushToDefaultBranch(env, event);
  if (!push.ok) {
    log(
      `The badge is published on pushes to the default branch${
        push.branch === null ? "" : ` (${push.branch})`
      } only: this run leaves it alone.`
    );
    return null;
  }
  const branch = env.NEMO_BADGE_BRANCH || "nemo-badges";
  const repository = env.GITHUB_REPOSITORY;
  if (!BRANCH_NAME.test(branch) || !repository || !env.GITHUB_TOKEN) {
    log(
      `::warning::nemo check's badge: ${
        BRANCH_NAME.test(branch)
          ? "no repository or token"
          : `"${branch}" is not a branch name`
      }`
    );
    return null;
  }
  const request = githubApi({
    fetch,
    apiUrl: env.GITHUB_API_URL || API_URL,
    token: env.GITHUB_TOKEN,
  });
  const badge = (() => {
    try {
      return JSON.parse(json);
    } catch {
      return {};
    }
  })();
  const files = [
    { path: BADGE_FILES.json, content: json },
    ...(svg === null ? [] : [{ path: BADGE_FILES.svg, content: svg }]),
  ];
  try {
    const outcome = await commitFiles(
      request,
      repository,
      branch,
      files,
      `nemo check: ${
        typeof badge.message === "string" ? badge.message : "badge"
      }`
    );
    log(`The badge on ${branch}: ${outcome}.`);
    if (env.GITHUB_STEP_SUMMARY) {
      appendFile(
        env.GITHUB_STEP_SUMMARY,
        badgeSnippet(repository, branch, svg !== null)
      );
    }
    return outcome;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const hint =
      error instanceof GitHubError &&
      (error.status === 403 || error.status === 404)
        ? " Give the job `permissions: contents: write`."
        : "";
    log(
      `::warning::nemo check could not publish its badge to ${branch} (${reason}).${hint}`
    );
    return null;
  }
}

if (isMain(process.argv[1], import.meta.url)) {
  runMain("nemo check's badge", publishBadge);
}
