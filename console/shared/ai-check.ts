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
  let yamlIndex = 0;
  for (const step of test.steps) {
    // A step's own verdict (an agent check's look, set live) wins over a note.
    const live = aiCheckOfStep(test, step);
    if (live !== null) {
      checks.set(step.stepId, live);
    }
    if (!isAiCheckStep(step)) {
      continue;
    }
    yamlIndex += 1;
    const note = notesByNumber.get(yamlIndex);
    if (note !== undefined && live === null) {
      checks.set(step.stepId, {
        note,
        shot: attachments.get(note.attachment) ?? null,
        markedShot: attachments.get(`${note.attachment}-marked`) ?? null,
      });
    }
  }
  return checks;
}

// The newest screenshot of the test whose file is "shots/<n>-<name>" (agent-run numbers each one).
function newestShot(test: ITestState, name: string): string | null {
  const suffix = `-${name}`;
  const found = test.shots.filter((shot) => {
    const base = shot.path.split("/").at(-1) ?? shot.path;
    return base.endsWith(suffix);
  });
  return found.at(-1)?.path ?? null;
}

// What an agent check's look decided about its step (`step.ai`, set when the step ends), as the
// note a YAML ai_check leaves, so the same row shows both. The model gave a verdict, or none.
export function aiCheckOfStep(
  test: ITestState,
  step: IStepState
): IStepAiCheck | null {
  const ai = step.ai;
  if (ai === null) {
    return null;
  }
  const image = ai.image ?? "";
  const marked = image.replace(/\.png$/, "-marked.png");
  return {
    note: {
      question: ai.question,
      outcome: ai.verdict ?? "not_judged",
      verdict: ai.verdict,
      confidence: ai.confidence,
      reason: ai.reason,
      attempts: [],
      attachment: image,
    },
    shot: image === "" ? null : newestShot(test, image),
    markedShot: image === "" ? null : newestShot(test, marked),
  };
}
