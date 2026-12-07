import { SCREENSHOTS_FOLDER } from "../hermes/screenshots.mts";
import { isRecord } from "../hermes/text.mts";

// What `nemo agent` shows of the agent's words, made readable: the machine's paths short (the
// temporary project and the agent's home are nobody's business; its screenshots folder is
// `screenshots/`, the person's home `~`), and a failed step's error one plain line instead of the
// tool's JSON. Pure functions: the folders come in as arguments.

/** How long a failed step's line may be. */
export const STEP_ERROR_LENGTH = 140;

/** The folders whose paths are shortened: the temporary project and the person's home. */
export interface IDisplayPlaces {
  project: string;
  home: string;
}

// The characters a path in free text goes on with (it ends at a space, a quote or a bracket).
const PATH_REST = "[^\\s'\"`()<>\\[\\],;]*";
// macOS's temporary folders are links: /var → /private/var, /tmp → /private/tmp.
const PRIVATE_LINKS = /^\/(?:private\/)?(var|tmp|etc)(?=\/|$)/;

/** A folder as the machine may spell it: as given, and on macOS with and without /private. */
export function pathVariants(folder: string): string[] {
  const trimmed = folder.replace(/\/+$/, "");
  if (trimmed === "") {
    return [];
  }
  const linked = PRIVATE_LINKS.exec(trimmed);
  if (linked === null) {
    return [trimmed];
  }
  const rest = trimmed.slice(linked[0].length);
  return [`/private/${linked[1]}${rest}`, `/${linked[1]}${rest}`];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function basename(rest: string): string {
  const parts = rest.split("/").filter((part) => part !== "");
  return parts[parts.length - 1] ?? "";
}

// A path under the temporary project: one in the agent's screenshots folder is screenshots/<file>
// (the folder itself screenshots/), anything else …/<file>.
function projectPath(rest: string): string {
  const marker = `/${SCREENSHOTS_FOLDER}`;
  const at = rest.indexOf(marker);
  if (at !== -1) {
    const inside = rest.slice(at + marker.length);
    const isFolder = inside === "" || inside.endsWith("/");
    return isFolder ? "screenshots/" : `screenshots/${basename(inside)}`;
  }
  const name = basename(rest);
  return name === "" ? "…/" : `…/${name}`;
}

/** The text with the project's paths shortened and the home written `~`. */
export function shortPaths(text: string, places: IDisplayPlaces): string {
  const rules: { folders: string[]; replace: (rest: string) => string }[] = [
    { folders: pathVariants(places.project), replace: projectPath },
    { folders: pathVariants(places.home), replace: (rest) => `~${rest}` },
  ];
  return rules.reduce(
    (shortened, rule) =>
      rule.folders
        // The longer spelling first: /private/var/… before /var/….
        .sort((left, right) => right.length - left.length)
        .reduce(
          (current, folder) =>
            current.replace(
              new RegExp(
                `${escapeRegExp(folder)}(?=/|$|[^\\w.-])(${PATH_REST})`,
                "g"
              ),
              (_match, rest: string) => rule.replace(rest)
            ),
          shortened
        ),
    text
  );
}

// An `"error": "…"` in JSON that does not parse (a tool's output reaches the stream cut short).
const ERROR_FIELD = /"error"\s*:\s*"((?:[^"\\]|\\.)*)/;

function plainLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** What a failed step's error says, in words: the tool's JSON `error`, else its text. */
export function stepErrorText(raw: string): string {
  const text = raw.trim();
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      isRecord(parsed) &&
      typeof parsed.error === "string" &&
      parsed.error !== ""
    ) {
      return plainLine(parsed.error);
    }
    if (
      isRecord(parsed) &&
      typeof parsed.message === "string" &&
      parsed.message !== ""
    ) {
      return plainLine(parsed.message);
    }
  } catch {
    const field = ERROR_FIELD.exec(text)?.[1];
    if (field !== undefined && field !== "") {
      return plainLine(field.replace(/\\(.)/g, "$1"));
    }
  }
  return plainLine(text);
}

function shorten(text: string, length: number): string {
  return text.length > length
    ? `${text.slice(0, length - 1).trimEnd()}…`
    : text;
}

/** A failed step's line: "this step failed: <why>", short, and whether the agent tried again. */
export function stepFailedLine(error: string, retried: boolean): string {
  const prefix = "this step failed: ";
  const suffix = retried ? " — the agent retried" : "";
  return `${prefix}${shorten(
    error,
    STEP_ERROR_LENGTH - prefix.length - suffix.length
  )}${suffix}`;
}
