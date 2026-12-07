import fs from "node:fs";
import path from "node:path";
import { parse, stringify } from "yaml";
import type { ICrystalDraft, IProvenance, IRecordedStep } from "../types";
import { PROPOSAL_COMMENT } from "./note";

// The crystallized test: the suite and the test the agent step was in (its keys as written), its
// steps before the agent step, then what the agent did and what it verified, tagged
// `crystallized`, under a header that says where it came from. Never a second path: it is a plain
// YAML test that `nemo test` runs like any other.

/** The tag every crystallized test has. */
export const CRYSTALLIZED_TAG = "crystallized";
/** An agent step's proposal: next to its test, never over it (not a *.test.yaml: it does not run). */
export const PROPOSAL_SUFFIX = ".crystallized.yaml";

const YAML_OPTIONS = { lineWidth: 0, aliasDuplicateObjects: false };
const COMMENT_WIDTH = 96;
// Keys of a test that a crystallized one does not keep: it runs on its own, every time.
const DROPPED_TEST_KEYS = ["steps", "only", "skip"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether a YAML step is an `agent` step, and whether it has `crystallize: true`. */
function agentStepOf(step: unknown): { crystallize: boolean } | null {
  if (!isRecord(step) || !("agent" in step)) {
    return null;
  }
  const args = step.agent;
  return { crystallize: isRecord(args) && args.crystallize === true };
}

/**
 * The suite and test an agent step is in, read from its YAML: the test named `title`, its steps
 * before its `occurrence`-th agent step with `crystallize: true` (1 for the first). Why not, as
 * a string: the step is inside a template, the test has `each` rows, an agent step comes before it.
 */
export function sourceOfStep(
  text: string,
  title: string,
  occurrence: number
): Omit<ICrystalDraft, "actions" | "assertions"> | string {
  const document: unknown = parse(text);
  if (!isRecord(document) || !Array.isArray(document.tests)) {
    return "its test file could not be read";
  }
  if (document.each !== undefined) {
    return "a test with `each` rows is not crystallized";
  }
  const test = document.tests.find(
    (candidate: unknown) => isRecord(candidate) && candidate.name === title
  );
  if (!isRecord(test) || !Array.isArray(test.steps)) {
    return `no test named "${title}" in its file`;
  }
  const steps: unknown[] = test.steps;
  const positions = steps.flatMap((step, index) =>
    agentStepOf(step)?.crystallize === true ? [index] : []
  );
  const position = positions[occurrence - 1];
  if (position === undefined) {
    return "only an agent step written in the test's own steps (not in a template) is crystallized";
  }
  const prelude = steps.slice(0, position);
  if (prelude.some((step) => agentStepOf(step) !== null)) {
    return "an agent step comes before it: its verification would run the agent again";
  }
  const { tests: _tests, ...suite } = document;
  const kept = Object.fromEntries(
    Object.entries(test).filter(([key]) => !DROPPED_TEST_KEYS.includes(key))
  );
  return { suite, test: kept, prelude };
}

/** The steps of a draft: the prelude, the actions, the assertions. */
export function draftSteps(draft: ICrystalDraft): unknown[] {
  const asYaml = (step: IRecordedStep): Record<string, unknown> => ({
    [step.keyword]: step.args,
  });
  return [
    ...draft.prelude,
    ...draft.actions.map(asYaml),
    ...draft.assertions.map((assertion) => asYaml(assertion.step)),
  ];
}

const WORDS_LENGTH = 120;

/** A YAML step in words, on one line: `click {role: link, name: Pricing}`, `goto /pricing`. */
export function stepWords(step: unknown): string {
  const words = (value: unknown): string => {
    if (Array.isArray(value)) {
      return `[${value.map(words).join(", ")}]`;
    }
    if (isRecord(value)) {
      return `{${Object.entries(value)
        .map(([key, inner]) => `${key}: ${words(inner)}`)
        .join(", ")}}`;
    }
    return String(value);
  };
  const text = isRecord(step)
    ? Object.entries(step)
        .map(([keyword, args]) =>
          args === null || args === undefined
            ? keyword
            : `${keyword} ${words(args)}`
        )
        .join(" ")
    : words(step);
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > WORDS_LENGTH
    ? `${line.slice(0, WORDS_LENGTH - 1)}…`
    : line;
}

/**
 * Why a verification run failed at a step: its place in the test (`index` from 0, of `total`),
 * the step in words, and the error's first line.
 */
export function failedStepWhy(
  index: number,
  total: number,
  step: unknown,
  error: string
): string {
  const first = error.split("\n")[0]?.trim() ?? "";
  return `step ${index + 1} of ${total} (${stepWords(step)}) failed: ${first}`;
}

// A crystallized suite's mark: "<suite> (crystallized)", the n-th past the first "(crystallized n)".
const CRYSTALLIZED_MARK = /\s*\(crystallized(?: \d+)?\)$/;

/**
 * A crystallized test's suite title: its source's, marked. Every YAML test is one Playwright test
 * of one spec file, where two of the same suite and title stop the whole run: the test it came
 * from is beside it (`--save`'s project, the proposal's folder, the console's store), so it never
 * keeps that title. `number` > 1 for another crystallized test of the same task.
 */
export function crystallizedSuiteTitle(suite: string, number = 1): string {
  const base = suite.replace(CRYSTALLIZED_MARK, "");
  return number > 1
    ? `${base} (crystallized ${number})`
    : `${base} (crystallized)`;
}

/** The draft as a test document (no header). */
export function draftDocument(draft: ICrystalDraft): Record<string, unknown> {
  const tags = Array.isArray(draft.suite.tags)
    ? draft.suite.tags.filter((tag): tag is string => typeof tag === "string")
    : [];
  return {
    ...draft.suite,
    ...(typeof draft.suite.suite === "string"
      ? { suite: crystallizedSuiteTitle(draft.suite.suite) }
      : {}),
    tags: [...new Set([...tags, CRYSTALLIZED_TAG])],
    tests: [{ ...draft.test, steps: draftSteps(draft) }],
  };
}

function wrapped(prefix: string, text: string): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let line = prefix;
  for (const word of words) {
    if (line.length + word.length + 1 > COMMENT_WIDTH && line.trim() !== "#") {
      lines.push(line);
      line = "#  ";
    }
    line = line.endsWith(" ") ? `${line}${word}` : `${line} ${word}`;
  }
  lines.push(line);
  return lines;
}

/** The header: crystallized from an agent run, when, by which model, the task, verdict, drops. */
export function provenanceHeader(
  provenance: IProvenance,
  aiChecks = 0
): string[] {
  return [
    ...wrapped(
      "#",
      `Crystallized by nemo ${provenance.version} from an agent run on ${
        provenance.date
      }${provenance.model === null ? "" : `, model ${provenance.model}`}.`
    ),
    ...wrapped("# Task:", provenance.task),
    ...wrapped("# The agent's verdict:", provenance.verdict),
    ...wrapped(
      "# Verified:",
      provenance.dropped.length === 0
        ? "a plain run of this test passed."
        : `a plain run of this test passed once it dropped ${provenance.dropped.join(
            "; "
          )}.`
    ),
    ...provenance.notes.flatMap((note) => wrapped("# Note:", note)),
    ...wrapped(
      "#",
      aiChecks === 0
        ? "It replays what the agent did, with no agent: deterministic and free."
        : `It replays what the agent did, with no agent: deterministic, and free but for its ${aiChecks} ai_check step${
            aiChecks === 1 ? "" : "s"
          } (one judge call each).`
    ),
    ...(provenance.proposal ? [PROPOSAL_COMMENT] : []),
  ];
}

/** The crystallized test's text: the header, then the test. */
export function draftYaml(
  draft: ICrystalDraft,
  provenance: IProvenance
): string {
  const aiChecks = draft.assertions.filter(
    (assertion) => assertion.step.keyword === "ai_check"
  ).length;
  return `${provenanceHeader(provenance, aiChecks).join("\n")}\n${stringify(
    draftDocument(draft),
    YAML_OPTIONS
  )}`;
}

const SLUG_LENGTH = 60;

// A test's title as a file name's part: "Opens the menu" → "opens-the-menu".
function slugOfTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_LENGTH)
    .replace(/-+$/g, "");
  return slug === "" ? "test" : slug;
}

/**
 * Where an agent step's proposal goes: next to its test, one per test and agent step
 * (`<file>.<test>.crystallized.yaml`; the n-th agent step's, past the first, `-agent-<n>`).
 */
export function proposalPath(
  testFile: string,
  testTitle: string,
  agentStep: number
): string {
  const base = testFile.replace(/\.test\.ya?ml$/, "").replace(/\.ya?ml$/, "");
  const step = agentStep > 1 ? `-agent-${agentStep}` : "";
  return `${base}.${slugOfTitle(testTitle)}${step}${PROPOSAL_SUFFIX}`;
}

const MAX_PROPOSAL_TRIES = 100;

/**
 * Writes a proposal as a new file: `file`, else the next free name beside it (`-2`, `-3`…). Never
 * over a file there (one the person edited stays), never through a link (`wx` creates the file
 * itself, or fails). Returns the file written.
 */
export function writeProposal(file: string, text: string): string {
  for (let tries = 0; tries < MAX_PROPOSAL_TRIES; tries += 1) {
    const candidate = freshFile(file);
    if (writeNew(candidate, text)) {
      return candidate;
    }
  }
  throw new Error(`no free name beside ${file}`);
}

/**
 * A file name not taken yet: `file` itself, else `name-2.test.yaml`, `name-3…`. Never over a file
 * that is there.
 */
export function freshFile(file: string): string {
  // A link is there too, even one that leads nowhere.
  const taken = (candidate: string): boolean => {
    try {
      fs.lstatSync(candidate);
      return true;
    } catch {
      return false;
    }
  };
  if (!taken(file)) {
    return file;
  }
  const folder = path.dirname(file);
  const name = path.basename(file);
  const match = /^(.*?)((?:\.test)?\.ya?ml)$/.exec(name);
  const stem = match?.[1] ?? name;
  const extension = match?.[2] ?? "";
  for (let number = 2; ; number += 1) {
    const candidate = path.join(folder, `${stem}-${number}${extension}`);
    if (!taken(candidate)) {
      return candidate;
    }
  }
}

/** Writes a new file, never over one that is there (`wx`): false when it is there. */
export function writeNew(file: string, text: string): boolean {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(file, text, { flag: "wx" });
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      return false;
    }
    throw error;
  }
}
