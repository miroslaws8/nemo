import {
  asTestFile,
  CRYSTALLIZED_NOTE,
  crystallizedCounts,
  readCrystallizedNote,
} from "../../engine/crystallize/note";
import { AGENT_NOTE, agentNoteSchema } from "../../engine/hermes/agent-note";
import { AGENT_STEP_ANNOTATION } from "../../engine/step-tree";
import { aiCheckNoteOf, markedName } from "./ai-check";
import type { IAgentNote, IStepAgent, IStepState, ITestState } from "./types";

// What each `agent` step of a test did, by the step: the agent steps that ran leave one note each,
// in the order they ran (engine/steps/agent.ts), and its checks and screenshots name their
// attachments (agent-<n>-<file>); one with `crystallize: true` also a `crystallized` note. Notes arrive with the test's end, so a running test has none yet.

/** The marker that gave a test the agent browser: nothing to show. */
export { AGENT_STEP_ANNOTATION };
/** A crystallizing agent step's note (shown on its step), its test as a file of its own, its counts in words. */
export { asTestFile, CRYSTALLIZED_NOTE, crystallizedCounts };

// "<number> agent: <skill>[ <arguments>]" (engine/runner.ts); a skipped one left no note.
const AGENT_STEP = /^\S+ agent: /;
const SKIPPED_STEP = / — skipped \(/;

function parseNote(description: string | null): IAgentNote | null {
  if (description === null) {
    return null;
  }
  try {
    const parsed = agentNoteSchema.safeParse(JSON.parse(description));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function agentStepsByStep(
  test: Pick<ITestState, "annotations" | "attachments"> & {
    steps: Pick<IStepState, "stepId" | "title">[];
  }
): Map<string, IStepAgent> {
  const attachments = new Map(
    test.attachments.map((attachment) => [attachment.name, attachment.path])
  );
  const pathOf = (name: string | null): string | null =>
    name === null ? null : attachments.get(name) ?? null;
  const notes = test.annotations
    .filter((annotation) => annotation.type === AGENT_NOTE)
    .map((annotation) => parseNote(annotation.description));
  const steps = test.steps.filter(
    (step) => AGENT_STEP.test(step.title) && !SKIPPED_STEP.test(step.title)
  );
  // An agent step with `crystallize: true` notes what came of it, by its number in the test.
  const crystallized = test.annotations
    .filter((annotation) => annotation.type === CRYSTALLIZED_NOTE)
    .flatMap((annotation) => {
      const read = readCrystallizedNote(annotation.description ?? undefined);
      return read === null ? [] : [read];
    });
  const rows = new Map<string, IStepAgent>();
  for (const [index, step] of steps.entries()) {
    const note = notes[index];
    if (note === undefined || note === null) {
      continue;
    }
    rows.set(step.stepId, {
      note,
      crystallized:
        crystallized.find((found) => found.agentStep === index + 1) ?? null,
      checks: note.checks.map((check) => ({
        note: aiCheckNoteOf(check),
        shot: pathOf(check.image),
        markedShot:
          check.image === null ? null : pathOf(markedName(check.image)),
      })),
      shots: note.screenshots.flatMap((name) => {
        const path = attachments.get(name);
        return path === undefined ? [] : [{ name, path }];
      }),
    });
  }
  return rows;
}

// A step of a test file that is an `agent` step, from its text: `- agent: …` (a skill's name, the
// skill with arguments, or the agent's part written inline) or `- { agent: … }`. A comment is
// not a step; text inside a block scalar that looks like one is taken for one (cheap, rare).
const AGENT_STEP_LINE = /^[ \t]*-[ \t]+(?:\{[ \t]*)?agent[ \t]*:/m;

/** Whether a test file's text has an `agent` step (the Tests page's AI badge). */
export function hasAgentStep(text: string): boolean {
  return AGENT_STEP_LINE.test(text);
}

const STORED_LABEL = /^store:(.+?)(?:@v\d+)?$/;
const TEST_SUFFIX = /\.test\.ya?ml$/;

/**
 * Where "Keep as a test" offers to save a crystallized test: beside the test it came from, under
 * tests/ (tests/demo/x.test.yaml or store:demo/x.test.yaml@v2 → demo/x-crystallized.test.yaml);
 * authored/<its title> when that file is not known.
 */
export function keptTestPath(file: string | null, title: string): string {
  const stored = file === null ? null : STORED_LABEL.exec(file);
  const underTests =
    stored !== null && stored !== undefined
      ? stored[1] ?? ""
      : file?.startsWith("tests/") === true
      ? file.slice("tests/".length)
      : "";
  if (TEST_SUFFIX.test(underTests)) {
    return underTests.replace(TEST_SUFFIX, "-crystallized.test.yaml");
  }
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return `authored/${slug === "" ? "agent" : slug}-crystallized.test.yaml`;
}
