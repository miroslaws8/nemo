import { AI_CHECK_NOTE, aiCheckNoteSchema } from "../../engine/ai/check-note";
import type {
  IAiCheckNote,
  IStepAiCheck,
  IStepState,
  ITestState,
} from "./types";

// What each ai_check of a test decided, by the step that asked: the note the n-th ai_check of the
// attempt left (its screenshot is "ai-check-<n>", engine/steps/ai-check.ts) belongs to the n-th
// ai_check step that ran. Notes arrive with the test's end, so a running test has none yet.

// "<number> ai_check: <question>" (engine/runner.ts); a skipped one ran no check.
const AI_CHECK_STEP = /^\S+ ai_check: /;
const SKIPPED_STEP = / — skipped \(/;
const NOTE_NUMBER = /^ai-check-(\d+)$/;

function parseNote(description: string | null): IAiCheckNote | null {
  if (description === null) {
    return null;
  }
  try {
    const parsed = aiCheckNoteSchema.safeParse(JSON.parse(description));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function isAiCheckStep(step: IStepState): boolean {
  return AI_CHECK_STEP.test(step.title) && !SKIPPED_STEP.test(step.title);
}

export function aiChecksByStep(test: ITestState): Map<string, IStepAiCheck> {
  const attachments = new Map(
    test.attachments.map((attachment) => [attachment.name, attachment.path])
  );
  const notesByNumber = new Map<number, IAiCheckNote>();
  for (const annotation of test.annotations) {
    if (annotation.type !== AI_CHECK_NOTE) {
      continue;
    }
    const note = parseNote(annotation.description);
    const number = note?.attachment.match(NOTE_NUMBER)?.[1];
    if (note !== null && number !== undefined) {
      notesByNumber.set(Number(number), note);
    }
  }

  const checks = new Map<string, IStepAiCheck>();
  test.steps.filter(isAiCheckStep).forEach((step, index) => {
    const note = notesByNumber.get(index + 1);
    if (note !== undefined) {
      checks.set(step.stepId, {
        note,
        shot: attachments.get(note.attachment) ?? null,
        markedShot: attachments.get(`${note.attachment}-marked`) ?? null,
      });
    }
  });
  return checks;
}
