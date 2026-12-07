import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { startUrlSchema } from "../check/options";
import { findProjectRoot } from "../paths";
import type { IMcpServerDeps, IMcpToolResult } from "../types";

// What the tools share: their answers (text, structured content, an error) and the inputs more
// than one of them takes (a site's address, a project's folder).

/** A tool's answer: text for the reader, structured content for the client. */
export function toolResult(
  text: string,
  structured: Record<string, unknown>
): IMcpToolResult {
  return {
    content: [{ type: "text", text }],
    structuredContent: structured,
  };
}

/** A tool's refusal or failure, in words the coding agent can act on. */
export function errorResult(text: string): IMcpToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

const CREDENTIALS_REFUSED =
  "basic-auth credentials in the URL are refused (user:password@…): nemo does not pass secrets through a tool call. Give the address without them";

function hasCredentials(text: string): boolean {
  const trimmed = text.trim();
  const parsed = URL.parse(
    trimmed.includes("://") ? trimmed : `https://${trimmed}`
  );
  return parsed !== null && (parsed.username !== "" || parsed.password !== "");
}

/** A site's address, as nemo check takes it, and never with credentials in it (said so). */
export const siteUrlSchema = z
  .string()
  .refine((text) => !hasCredentials(text), CREDENTIALS_REFUSED)
  .pipe(startUrlSchema)
  .describe(
    "The page to start on: http(s)://…, a local dev server too (http://localhost:3000). example.com means https://example.com."
  );

/** The project argument: a folder with nemo.config.yaml (or inside one). */
export const projectSchema = z
  .string()
  .trim()
  .min(1)
  .optional()
  .describe(
    "The nemo project's folder (nemo.config.yaml), absolute or relative to where the server started; default: the folder the server started in (or the nearest one above with a config)."
  );

/** The project a call works in, or why there is none. */
export function projectFor(
  project: string | undefined,
  deps: IMcpServerDeps
): { root: string } | { error: string } {
  const start =
    project === undefined ? deps.cwd : path.resolve(deps.cwd, project);
  if (project !== undefined && !fs.existsSync(start)) {
    return { error: `project: ${start} does not exist` };
  }
  const root = findProjectRoot(start, project === undefined ? deps.env : {});
  if (root === null) {
    return {
      error: `no nemo project in ${start} (no nemo.config.yaml there or above). Run \`npx nemo init\` in the app's repository, or pass \`project\` with the folder that has nemo.config.yaml. nemo_check and nemo_agent need no project.`,
    };
  }
  return { root };
}

/** A command's message with its options named as the tool's arguments (--device → device). */
export function argumentWords(
  text: string,
  words: Readonly<Record<string, string>>
): string {
  return Object.entries(words).reduce(
    (changed, [option, argument]) => changed.replaceAll(option, argument),
    text
  );
}
