import {
  addFirstTest,
  canAddFirstTest,
  insertSteps,
  readOutline,
  seedText,
  setHeader,
} from "./test-blocks";
import { tierFor } from "./tier-rule";
import type {
  IOutlineTest,
  IRecordContext,
  IRecordedChange,
  IRecordedStepMessage,
  IRecordingPlace,
  IStepValue,
  ITestOutline,
  ITierInfo,
} from "./types";

// What a recording does to the editor's text (Builder → Record): each recorded step goes in after
// the selected block, the first step that writes makes the test clean up after itself (a tier
// that may write, a Track block), and the end adds the error check every test needs. Pure: the
// place it returns carries what the recording has seen so far, and the caller passes it back.

export const DATA_TITLE = "${test.data_title}";

const RECORDED_TEST_NAME = "Recorded";
const NO_ERRORS: IStepValue = { keyword: "expect_no_errors", args: true };
const NO_TRACK_KINDS_NOTE =
  "This step writes data and nothing will clean it up: no kind of record is registered (engine/cleanup/gateways.ts).";

/** Where a recording starts: after the selected step, or at the end of the selected test. */
export function recordingPlace(
  test: number,
  after: number | null
): IRecordingPlace {
  return { test, after, wrote: false, lastFill: null };
}

function outlineOf(text: string): ITestOutline {
  const result = readOutline(text);
  if (result.state !== "outline") {
    throw new Error("the YAML has an error: fix it in the YAML tab");
  }
  return result.outline;
}

function testAt(outline: ITestOutline, index: number): IOutlineTest {
  const test = outline.tests[index];
  if (test === undefined) {
    throw new Error(`the file has no test ${index + 1}`);
  }
  return test;
}

function tierInfo(name: string, tiers: ITierInfo[]): ITierInfo | null {
  return tiers.find((tier) => tier.name === name) ?? null;
}

function firstTier(tiers: ITierInfo[]): string {
  return tierFor(null, { writes: false, agent: false }, tiers);
}

/**
 * Puts the steps in after the place; an empty text (or a header with no tests yet) becomes a file
 * with one test holding them. The place returned points at the last step put in.
 */
function placeSteps(
  text: string,
  place: IRecordingPlace,
  steps: IStepValue[],
  context: IRecordContext
): { text: string; place: IRecordingPlace } {
  const [first, ...rest] = steps;
  if (first === undefined) {
    return { text, place };
  }
  if (readOutline(text).state === "empty") {
    const seeded = seedText(
      context.suite,
      firstTier(context.tiers),
      RECORDED_TEST_NAME,
      first
    );
    return placeSteps(seeded, { ...place, test: 0, after: 0 }, rest, context);
  }
  if (canAddFirstTest(text)) {
    return placeSteps(
      addFirstTest(text, RECORDED_TEST_NAME, first),
      { ...place, test: 0, after: 0 },
      rest,
      context
    );
  }
  const test = testAt(outlineOf(text), place.test);
  const at =
    place.after === null
      ? test.steps.length
      : Math.min(place.after + 1, test.steps.length);
  return {
    text: insertSteps(text, place.test, at, steps),
    place: { ...place, after: at + steps.length - 1 },
  };
}

function setTier(text: string, tier: string): string {
  return outlineOf(text).header.tier === tier
    ? text
    : setHeader(text, "tier", tier);
}

/** One recorded step into the file, after the place. */
export function applyRecordedStep(
  text: string,
  place: IRecordingPlace,
  message: IRecordedStepMessage,
  context: IRecordContext
): IRecordedChange {
  const step: IStepValue = {
    keyword: message.step.keyword,
    args: message.step.args,
    ...(message.step.comment === undefined
      ? {}
      : { comment: message.step.comment }),
  };
  const firstWrite = message.writes.length > 0 && !place.wrote;
  const trackKind = context.trackKinds[0];
  const steps =
    firstWrite && trackKind !== undefined
      ? [
          step,
          {
            keyword: "track",
            args: { kind: trackKind, title: DATA_TITLE },
          },
        ]
      : [step];
  const placed = placeSteps(text, place, steps, context);
  const notes: string[] = [];
  let next = placed.text;
  if (firstWrite) {
    const current = outlineOf(next).header.tier;
    const agent = tierInfo(current, context.tiers)?.agent ?? false;
    next = setTier(
      next,
      tierFor(current, { writes: true, agent }, context.tiers)
    );
    if (place.lastFill !== null) {
      notes.push(`Use ${DATA_TITLE} for what was typed in ${place.lastFill}?`);
    }
    if (trackKind === undefined) {
      notes.push(NO_TRACK_KINDS_NOTE);
    }
  }
  return {
    text: next,
    place: {
      ...placed.place,
      wrote: place.wrote || message.writes.length > 0,
      lastFill:
        message.step.keyword === "fill" ? message.words : place.lastFill,
    },
    notes,
  };
}

/** A block from check mode (or its buttons) into the file; an AI look moves to a tier that has the agent. */
export function applyCheck(
  text: string,
  place: IRecordingPlace,
  step: IStepValue,
  context: IRecordContext
): IRecordedChange {
  const placed = placeSteps(text, place, [step], context);
  let next = placed.text;
  if (step.keyword === "agent") {
    const current = outlineOf(next).header.tier;
    const writes = !(tierInfo(current, context.tiers)?.readOnly ?? true);
    next = setTier(
      next,
      tierFor(current, { writes, agent: true }, context.tiers)
    );
  }
  return { text: next, place: placed.place, notes: [] };
}

/** The end of a recording: the test ends with the error check, once. */
export function finishRecording(text: string, place: IRecordingPlace): string {
  const result = readOutline(text);
  if (result.state !== "outline") {
    return text;
  }
  const test = result.outline.tests[place.test];
  if (test === undefined) {
    return text;
  }
  const last = test.steps.at(-1);
  if (last !== undefined && last.keyword === NO_ERRORS.keyword) {
    return text;
  }
  return insertSteps(text, place.test, test.steps.length, [NO_ERRORS]);
}
