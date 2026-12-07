import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { slugOf } from "../ai/author/draft";
import { freshFile, writeNew } from "../crystallize/draft";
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
  if (!writeNew(destination.file, yaml)) {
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
    yaml,
    summary: `Crystallized: ${shown(destination.file)} (${counted(
      note
    )}), verified: passed${dropped}${
      destination.note === null ? "" : `; ${destination.note}`
    }`,
  };
}
