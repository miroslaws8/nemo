import { Document, isMap, parse, parseDocument } from "yaml";
import { z } from "zod";
import { e2eConfigSchema, nameSchema } from "../config";
import type { INewEnvironment } from "../types";

function entryOf(settings: INewEnvironment): Record<string, unknown> {
  const entry: Record<string, unknown> = { base_url: settings.base_url };
  if (settings.api_url !== undefined) {
    entry.api_url = settings.api_url;
  }
  if (settings.credentials !== undefined) {
    entry.credentials = settings.credentials;
  }
  if (settings.login !== undefined) {
    entry.login = settings.login;
  }
  if (settings.guarded !== undefined) {
    entry.guarded = settings.guarded;
  }
  if (settings.ai !== undefined) {
    entry.ai = settings.ai;
  }
  return entry;
}

const SECTION_START = /^environments:\s*(#.*)?$/;
const TOP_LEVEL_LINE = /^[^\s#]/;
const UNINDENTED_COMMENT_OR_BLANK = /^(#.*)?\s*$/;

// The yaml text of one `name: {…}` entry, indented to sit under `environments:`.
function entryText(name: string, settings: INewEnvironment): string {
  const document = new Document();
  const entry = document.createNode(entryOf(settings));
  if (isMap(entry)) {
    const loginNode = entry.get("login", true);
    if (isMap(loginNode)) {
      loginNode.flow = true;
    }
  }
  document.set(name, entry);
  return document
    .toString({ lineWidth: 0 })
    .trimEnd()
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
}

// Where a new entry goes: after the last line of `environments:`, before the comments and
// blank lines that lead into the next top-level key.
function insertionIndex(lines: string[]): number {
  const start = lines.findIndex((line) => SECTION_START.test(line));
  if (start === -1) {
    throw new Error("e2e.config.yaml has no `environments:` section");
  }
  let end = lines.findIndex(
    (line, index) => index > start && TOP_LEVEL_LINE.test(line)
  );
  if (end === -1) {
    end = lines.length;
  }
  while (end - 1 > start && UNINDENTED_COMMENT_OR_BLANK.test(lines[end - 1])) {
    end -= 1;
  }
  return end;
}

/**
 * The text of e2e.config.yaml with a new environment last under `environments`: the rest of the
 * file is kept byte for byte (comments, order, formatting). Throws a readable Error when the
 * name is taken or invalid, or the result fails the engine's config schema: the caller writes
 * nothing then.
 */
export function addEnvironment(
  configText: string,
  name: string,
  settings: INewEnvironment
): string {
  const nameCheck = nameSchema.safeParse(name);
  if (!nameCheck.success) {
    throw new Error(
      `environment name "${name}": ${
        nameCheck.error.issues[0]?.message ?? "invalid"
      }`
    );
  }
  const document = parseDocument(configText);
  if (document.errors.length > 0) {
    throw new Error(`e2e.config.yaml: ${document.errors[0].message}`);
  }
  if (document.hasIn(["environments", name])) {
    throw new Error(`environment "${name}" already exists in e2e.config.yaml`);
  }

  const lines = configText.split("\n");
  lines.splice(insertionIndex(lines), 0, entryText(name, settings));
  const text = lines.join("\n");

  const parsed = e2eConfigSchema.safeParse(parse(text));
  if (!parsed.success) {
    throw new Error(
      `the new environment is invalid: ${z.prettifyError(parsed.error)}`
    );
  }
  return text;
}
