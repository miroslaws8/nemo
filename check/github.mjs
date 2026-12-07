// What the action's scripts share (comment.mjs, badge.mjs): GitHub's REST API with the job's
// token, and how a script knows Node runs it. Plain Node, no packages.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const API_URL = "https://api.github.com";

/** An answer of GitHub's that is not 2xx: its status and message. */
export class GitHubError extends Error {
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
 * The GitHub REST API with a token: request(method, route, body?) → the answer's JSON (null for
 * 204), or a GitHubError.
 * @param {{ fetch: typeof fetch, apiUrl: string, token: string }} options
 */
export function githubApi({ fetch, apiUrl, token }) {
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
 * A file's text, or null when it cannot be read.
 * @param {string} file
 * @returns {string | null}
 */
export function readFileOrNull(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

/**
 * The event's payload, or {} (run outside Actions, or no file).
 * @param {(file: string) => string | null} readFile
 * @param {string | undefined} eventPath
 * @returns {Record<string, any>}
 */
export function readEvent(readFile, eventPath) {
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
 * Whether Node runs the module at `moduleUrl` itself (`node <file>`), not a test importing it:
 * both paths resolved, as a runner's work folder may be a symlink.
 * @param {string | undefined} script process.argv[1]
 * @param {string} moduleUrl import.meta.url
 */
export function isMain(script, moduleUrl) {
  if (!script) {
    return false;
  }
  try {
    return (
      fs.realpathSync(path.resolve(script)) ===
      fs.realpathSync(fileURLToPath(moduleUrl))
    );
  } catch {
    return false;
  }
}

/**
 * Runs a script's main with the real world, never failing the job: what throws is a warning.
 * @param {string} name
 * @param {(io: {
 *   env: Record<string, string | undefined>,
 *   fetch: typeof fetch,
 *   readFile: (file: string) => string | null,
 *   appendFile: (file: string, text: string) => void,
 *   log: (line: string) => void,
 * }) => Promise<unknown>} main
 */
export function runMain(name, main) {
  main({
    env: process.env,
    fetch: globalThis.fetch,
    readFile: readFileOrNull,
    appendFile: (file, text) => fs.appendFileSync(file, text),
    log: (line) => console.log(line),
  }).catch((error) => {
    console.log(
      `::warning::${name}: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  });
}
