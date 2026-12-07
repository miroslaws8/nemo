import fs from "node:fs";
import path from "node:path";
import { parse, parseDocument } from "yaml";
import { slugOf } from "../ai/author/draft";
import {
  crystallizedSuiteTitle,
  freshFile,
  writeNew,
} from "../crystallize/draft";
import {
  asTestFile,
  CRYSTALLIZED_NOTE,
  crystallizedCounts,
  readCrystallizedNote,
} from "../crystallize/note";
import { configPath, findProjectRoot } from "../paths";
import type {
  IAgentCmdOptions,
  IAgentCrystallized,
  ICrystallizedNote,
} from "../types";
import { AGENT_TIER } from "./project";

// nemo agent --crystallize: the generated test's agent step crystallizes what the agent did (the
// engine's own step, engine/crystallize/); this places the test it made. --crystallize <file>
// writes that file; --save <dir> puts it in that project's tests/agent/; else the project the
// command runs in, when it has the tier `ai` and an environment on the same site; else
// ./nemo-crystallized/. nemo mcp names its call's folder: its nemo-crystallized/, whatever project
// is around. Never over a file that is there.

/** Where a test goes when there is no project to put it in. */
export const CRYSTALLIZED_FOLDER = "nemo-crystallized";
const TESTS_SUBFOLDER = path.join("tests", "agent");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The crystallized note the run's test left; null: none (the agent step never got to it). */
export function crystallizedNoteOf(
  annotations: readonly { type: string; description: string }[]
): ICrystallizedNote | null {
  const found = annotations.find(
    (annotation) => annotation.type === CRYSTALLIZED_NOTE
  );
  return found === undefined ? null : readCrystallizedNote(found.description);
}

// Why the project at `root` cannot take the test (its tier, its site); null: it can.
function projectRefusal(root: string, baseUrl: string): string | null {
  let config: unknown;
  try {
    config = parse(fs.readFileSync(configPath(root), "utf8"));
  } catch {
    return "its config could not be read";
  }
  if (!isRecord(config)) {
    return "its config could not be read";
  }
  const tiers = isRecord(config.tiers) ? config.tiers : {};
  if (!(AGENT_TIER in tiers)) {
    return `it has no tier "${AGENT_TIER}"`;
  }
  const environments = isRecord(config.environments) ? config.environments : {};
  const origin = new URL(baseUrl).origin;
  const sameSite = Object.values(environments).some((environment) => {
    if (!isRecord(environment) || typeof environment.base_url !== "string") {
      return false;
    }
    try {
      return new URL(environment.base_url).origin === origin;
    } catch {
      return false;
    }
  });
  return sameSite ? null : `none of its environments is ${origin}`;
}

/**
 * Where the test goes: the file, and a note when the project it runs in could not take it.
 * `error` when --crystallize names a file that is there (never over it).
 */
export function crystallizedDestination(
  options: Pick<
    IAgentCmdOptions,
    "task" | "baseUrl" | "save" | "crystallizeFile" | "crystallizeFolder"
  >,
  cwd: string,
  env: NodeJS.ProcessEnv
): { file: string; note: string | null } | { error: string } {
  if (options.crystallizeFile !== null) {
    const file = path.resolve(cwd, options.crystallizeFile);
    return fs.existsSync(file)
      ? {
          error: `${options.crystallizeFile} is there already: nemo never writes over a test`,
        }
      : { file, note: null };
  }
  const name = `${slugOf(options.task)}.test.yaml`;
  if (options.crystallizeFolder !== null) {
    return {
      file: freshFile(
        path.join(options.crystallizeFolder, CRYSTALLIZED_FOLDER, name)
      ),
      note: null,
    };
  }
  if (options.save !== null) {
    return {
      file: freshFile(path.resolve(cwd, options.save, TESTS_SUBFOLDER, name)),
      note: null,
    };
  }
  const root = findProjectRoot(cwd, env);
  const refusal = root === null ? null : projectRefusal(root, options.baseUrl);
  if (root !== null && refusal === null) {
    return {
      file: freshFile(path.join(root, TESTS_SUBFOLDER, name)),
      note: null,
    };
  }
  return {
    file: freshFile(path.resolve(cwd, CRYSTALLIZED_FOLDER, name)),
    note:
      root === null || refusal === null
        ? null
        : `not in the project at ${root}: ${refusal}`,
  };
}

// Folders a project's tests are never in.
const SKIPPED_FOLDERS = new Set(["node_modules", "reports", "test-results"]);
const TEST_FILE = /\.test\.ya?ml$/;

// Every "suite › test" title of the YAML tests under `root` (a file that does not read is skipped).
function takenTitles(root: string): Set<string> {
  const titles = new Set<string>();
  const visit = (folder: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".") && !SKIPPED_FOLDERS.has(entry.name)) {
          visit(full);
        }
      } else if (entry.isFile() && TEST_FILE.test(entry.name)) {
        for (const title of titlesOf(full)) {
          titles.add(title);
        }
      }
    }
  };
  visit(root);
  return titles;
}

function titlesOf(file: string): string[] {
  let document: unknown;
  try {
    document = parse(fs.readFileSync(file, "utf8"));
  } catch {
    return [];
  }
  if (!isRecord(document) || typeof document.suite !== "string") {
    return [];
  }
  const suite = document.suite;
  return Array.isArray(document.tests)
    ? document.tests.flatMap((test: unknown) =>
        isRecord(test) && typeof test.name === "string"
          ? [`${suite}\u0000${test.name}`]
          : []
      )
    : [];
}

/**
 * The crystallized test with a suite title no test under `root` has: as it is, else
 * "(crystallized 2)", "(crystallized 3)"… (every YAML test is one Playwright test of one spec,
 * where a title twice stops the whole run). Its header stays.
 */
export function withFreeSuiteTitle(yaml: string, root: string): string {
  const document = parseDocument(yaml);
  const suite = document.get("suite");
  const tests: unknown = document.toJS();
  if (
    typeof suite !== "string" ||
    !isRecord(tests) ||
    !Array.isArray(tests.tests)
  ) {
    return yaml;
  }
  const names = tests.tests.flatMap((test: unknown) =>
    isRecord(test) && typeof test.name === "string" ? [test.name] : []
  );
  const taken = takenTitles(root);
  const free = (title: string): boolean =>
    names.every((name) => !taken.has(`${title}\u0000${name}`));
  if (free(suite)) {
    return yaml;
  }
  for (let number = 2; ; number += 1) {
    const title = crystallizedSuiteTitle(suite, number);
    if (free(title)) {
      document.set("suite", title);
      return document.toString({ lineWidth: 0 });
    }
  }
}

// The project the test goes into (--save's, even before it is written), else its folder.
function projectOf(
  file: string,
  options: Pick<IAgentCmdOptions, "save">,
  cwd: string
): string {
  if (options.save !== null) {
    return path.resolve(cwd, options.save);
  }
  const folder = path.dirname(file);
  return findProjectRoot(folder, {}) ?? folder;
}

function counted(note: ICrystallizedNote): string {
  return crystallizedCounts(note);
}

/** Places the crystallized test the run made (or says why there is none). */
export function placeCrystallized(
  note: ICrystallizedNote | null,
  options: Pick<
    IAgentCmdOptions,
    "task" | "baseUrl" | "save" | "crystallizeFile" | "crystallizeFolder"
  >,
  cwd: string,
  env: NodeJS.ProcessEnv,
  shown: (file: string) => string
): IAgentCrystallized {
  if (note === null) {
    return {
      verified: false,
      file: null,
      yaml: null,
      summary: "Not crystallized: the agent step did not get to it.",
    };
  }
  const dropped =
    note.dropped.length === 0 ? "" : ` (dropped ${note.dropped.join("; ")})`;
  if (note.outcome !== "verified" || note.yaml === null) {
    return {
      verified: false,
      file: null,
      yaml: null,
      summary: `Not crystallized: ${note.why}${dropped}`,
    };
  }
  const yaml = asTestFile(note.yaml);
  const destination = crystallizedDestination(options, cwd, env);
  if ("error" in destination) {
    return {
      verified: true,
      file: null,
      yaml,
      summary: `Crystallized (${counted(
        note
      )}), verified: passed, but not written: ${destination.error}`,
    };
  }
  const written = withFreeSuiteTitle(
    yaml,
    projectOf(destination.file, options, cwd)
  );
  if (!writeNew(destination.file, written)) {
    return {
      verified: true,
      file: null,
      yaml,
      summary: `Crystallized (${counted(
        note
      )}), verified: passed, but not written: ${shown(
        destination.file
      )} is there already`,
    };
  }
  return {
    verified: true,
    file: destination.file,
    yaml: written,
    summary: `Crystallized: ${shown(destination.file)} (${counted(
      note
    )}), verified: passed${dropped}${
      destination.note === null ? "" : `; ${destination.note}`
    }`,
  };
}
