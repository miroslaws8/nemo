import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parse } from "yaml";
import { testFileSchema } from "../../engine/schema.ts";
import {
  applyCheck,
  applyRecordedStep,
  DATA_TITLE,
  finishRecording,
  recordingPlace,
} from "../shared/recorded-steps.ts";
import { readOutline } from "../shared/test-blocks.ts";
import type {
  IRecordContext,
  IRecordedStepMessage,
  IRecordingPlace,
  ITestOutline,
} from "../shared/types.ts";

const TIERS = [
  { name: "smoke", description: null, needs: [], readOnly: true, agent: false },
  {
    name: "regression",
    description: null,
    needs: [],
    readOnly: false,
    agent: false,
  },
  {
    name: "ai",
    description: null,
    needs: ["smoke"],
    readOnly: false,
    agent: true,
  },
];

const CONTEXT: IRecordContext = {
  suite: "Pricing",
  tiers: TIERS,
  trackKinds: ["quiz"],
};

const FILE = `suite: Pricing
tier: smoke
tags: [demo]

tests:
  - name: opens pricing
    steps:
      - goto: /
      - expect_visible: { css: h1 } # the title
      - expect_no_errors: true
`;

function recorded(
  keyword: string,
  args: unknown,
  extra: Partial<IRecordedStepMessage> = {}
): IRecordedStepMessage {
  return {
    type: "step",
    step: { keyword, args },
    words: 'the field "Title"',
    fragile: false,
    writes: [],
    secret: false,
    ...extra,
  };
}

function outline(text: string): ITestOutline {
  const result = readOutline(text);
  assert.equal(result.state, "outline");
  if (result.state !== "outline") {
    throw new Error("unreachable");
  }
  return result.outline;
}

function keywords(text: string): (string | null)[] {
  return outline(text).tests[0]?.steps.map((step) => step.keyword) ?? [];
}

describe("recorded steps into the file", () => {
  it("the first step seeds a file the schema accepts", () => {
    const change = applyRecordedStep(
      "",
      recordingPlace(0, null),
      recorded("goto", "/pricing"),
      CONTEXT
    );
    assert.ok(testFileSchema.safeParse(parse(change.text)).success);
    assert.deepEqual(keywords(change.text), ["goto"]);
    assert.equal(outline(change.text).header.tier, "smoke");
    assert.equal(outline(change.text).header.suite, "Pricing");
    assert.deepEqual(change.place, {
      test: 0,
      after: 0,
      wrote: false,
      lastFill: null,
    });
  });

  it("steps go after the selected block, in order", () => {
    let place: IRecordingPlace = recordingPlace(0, 0);
    let text = FILE;
    for (const button of ["Menu", "Pricing"]) {
      const change = applyRecordedStep(
        text,
        place,
        recorded("click", { button }),
        CONTEXT
      );
      text = change.text;
      place = change.place;
    }
    assert.deepEqual(keywords(text), [
      "goto",
      "click",
      "click",
      "expect_visible",
      "expect_no_errors",
    ]);
    assert.ok(text.includes("- expect_visible: { css: h1 } # the title"));
    assert.equal(place.after, 2);
    const steps = outline(text).tests[0]?.steps ?? [];
    assert.deepEqual(steps[1]?.args, { button: "Menu" });
    assert.deepEqual(steps[2]?.args, { button: "Pricing" });
  });

  it("the first write switches smoke to regression and adds a Track block", () => {
    let place = recordingPlace(0, 0);
    const typed = applyRecordedStep(
      FILE,
      place,
      recorded("fill", { label: "Title", value: "My quiz" }),
      CONTEXT
    );
    place = typed.place;
    const saved = applyRecordedStep(
      typed.text,
      place,
      recorded("click", { button: "Save" }, { writes: ["POST /api/quizzes"] }),
      CONTEXT
    );
    assert.equal(outline(saved.text).header.tier, "regression");
    assert.deepEqual(keywords(saved.text), [
      "goto",
      "fill",
      "click",
      "track",
      "expect_visible",
      "expect_no_errors",
    ]);
    assert.deepEqual(outline(saved.text).tests[0]?.steps[3]?.args, {
      kind: "quiz",
      title: DATA_TITLE,
    });
    assert.deepEqual(saved.notes, [
      `Use ${DATA_TITLE} for what was typed in the field "Title"?`,
    ]);
    assert.equal(saved.place.after, 3);
    assert.equal(saved.place.wrote, true);
    assert.ok(testFileSchema.safeParse(parse(saved.text)).success);
  });

  it("no track kinds: no Track block, a note instead", () => {
    const change = applyRecordedStep(
      FILE,
      recordingPlace(0, 0),
      recorded("click", { button: "Save" }, { writes: ["POST /api/items"] }),
      { ...CONTEXT, trackKinds: [] }
    );
    assert.deepEqual(keywords(change.text), [
      "goto",
      "click",
      "expect_visible",
      "expect_no_errors",
    ]);
    assert.equal(outline(change.text).header.tier, "regression");
    assert.deepEqual(change.notes, [
      "This step writes data and nothing will clean it up: no kind of record is registered (nemo.plugins.ts → gateways).",
    ]);
  });

  it("a second write adds nothing", () => {
    const first = applyRecordedStep(
      FILE,
      recordingPlace(0, 0),
      recorded("click", { button: "Save" }, { writes: ["POST /api/items"] }),
      CONTEXT
    );
    const second = applyRecordedStep(
      first.text,
      first.place,
      recorded(
        "click",
        { button: "Save again" },
        { writes: ["PUT /api/items/1"] }
      ),
      CONTEXT
    );
    assert.deepEqual(keywords(second.text), [
      "goto",
      "click",
      "track",
      "click",
      "expect_visible",
      "expect_no_errors",
    ]);
    assert.deepEqual(second.notes, []);
  });

  it("a password fill keeps its comment", () => {
    const change = applyRecordedStep(
      FILE,
      recordingPlace(0, null),
      recorded(
        "fill",
        { label: "Password", value: "" },
        {
          secret: true,
          step: {
            keyword: "fill",
            args: { label: "Password", value: "" },
            comment: "a password: not recorded",
          },
        }
      ),
      CONTEXT
    );
    assert.ok(
      change.text.includes(
        '- fill: { label: Password, value: "" } # a password: not recorded'
      ),
      change.text
    );
  });

  it("an AI look moves the tier to the agent tier", () => {
    const change = applyCheck(
      FILE,
      recordingPlace(0, 1),
      { keyword: "agent", args: { do: ["look for what is broken"] } },
      CONTEXT
    );
    assert.equal(outline(change.text).header.tier, "ai");
    assert.deepEqual(keywords(change.text), [
      "goto",
      "expect_visible",
      "agent",
      "expect_no_errors",
    ]);
  });

  it("finishing adds the error check once", () => {
    const change = applyRecordedStep(
      FILE,
      recordingPlace(0, null),
      recorded("click", { button: "Pricing" }),
      CONTEXT
    );
    const once = finishRecording(change.text, change.place);
    const twice = finishRecording(once, change.place);
    assert.equal(twice, once);
    const found = keywords(twice).filter(
      (keyword) => keyword === "expect_no_errors"
    );
    assert.equal(found.length, 2);
    assert.equal(keywords(twice).at(-1), "expect_no_errors");
    const seeded = applyRecordedStep(
      "",
      recordingPlace(0, null),
      recorded("goto", "/"),
      CONTEXT
    );
    const finished = finishRecording(
      finishRecording(seeded.text, seeded.place),
      seeded.place
    );
    assert.deepEqual(keywords(finished), ["goto", "expect_no_errors"]);
  });
});
