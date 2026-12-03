import { EXPLORE_NOTE, exploreNoteSchema } from "../../engine/ai/explore/note";
import type {
  IExploreNote,
  IStepExplore,
  IStepState,
  ITestState,
} from "./types";

// What each explore step of a test found, by the step: the explore steps that ran leave one note
// each, in the order they ran (engine/steps/explore.ts), and each finding names its marked
// screenshot (explore-<n>-<k>). Notes arrive with the test's end, so a running test has none yet.

// "<number> explore: <focus>" (engine/runner.ts); a skipped one left no note.
const EXPLORE_STEP = /^\S+ explore: /;
const SKIPPED_STEP = / — skipped \(/;

function parseNote(description: string | null): IExploreNote | null {
  if (description === null) {
    return null;
  }
  try {
    const parsed = exploreNoteSchema.safeParse(JSON.parse(description));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function exploresByStep(
  test: Pick<ITestState, "annotations" | "attachments"> & {
    steps: Pick<IStepState, "stepId" | "title">[];
  }
): Map<string, IStepExplore> {
  const attachments = new Map(
    test.attachments.map((attachment) => [attachment.name, attachment.path])
  );
  const notes = test.annotations
    .filter((annotation) => annotation.type === EXPLORE_NOTE)
    .map((annotation) => parseNote(annotation.description));
  const steps = test.steps.filter(
    (step) => EXPLORE_STEP.test(step.title) && !SKIPPED_STEP.test(step.title)
  );
  const explores = new Map<string, IStepExplore>();
  for (const [index, step] of steps.entries()) {
    const note = notes[index];
    if (note === undefined || note === null) {
      continue;
    }
    const shots = new Map<string, string>();
    for (const finding of note.findings) {
      const path = attachments.get(finding.attachment);
      if (path !== undefined) {
        shots.set(finding.attachment, path);
      }
    }
    explores.set(step.stepId, { note, shots });
  }
  return explores;
}
