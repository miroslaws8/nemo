import {
  addFirstTest,
  addTest,
  blockAtLine,
  canAddFirstTest,
  insertSteps,
  readOutline,
  seedText,
  setHeader,
} from "@shared/test-blocks";
import { buildCatalog } from "@shared/step-catalog";
import { tierFor } from "@shared/tier-rule";
import type {
  IBlockRef,
  IOutlineResult,
  IStepCatalog,
  IStepForm,
  IStepValue,
  ITestProblem,
  ITierNeeds,
} from "@shared/types";
import { computed, ref } from "vue";
import type { ComputedRef, Ref } from "vue";
import testFileSchema from "../../../../schema/test-file.schema.json";
import { messageOf } from "@/lib/api";
import { suiteOf } from "@/lib/paths";
import { consoleConfig } from "@/state/config";
import type { IBuilderSelection, IStepPlace } from "@/types";

// The state behind the test builder (components/test-builder/): the editor's text read as blocks,
// the selected block, and every edit as one function over the text (console/shared/test-blocks.ts).
// An edit that throws (text that is not an outline, a value that cannot be written) is shown, not
// thrown at the page.

const FIRST_TEST_NAME = "A new test";

const catalog: IStepCatalog = buildCatalog(testFileSchema);

// What a step asks of its test's tier, by keyword: a track step writes data, an agent step needs a
// tier that allows agent steps.
const STEP_NEEDS: Record<string, Partial<ITierNeeds>> = {
  agent: { agent: true },
  track: { writes: true },
};

// A new step's arguments when the palette adds it: a value the form accepts, to be replaced at once.
const NEW_ARGS: Record<string, unknown> = {
  goto: "/",
  expect_url: { contains: "/" },
  click: { button: "Button name" },
  fill: { label: "Field label", value: "text" },
  press: "Enter",
  expect: { text: "Text on the page", visible: true },
  expect_visible: { text: "Text on the page" },
  expect_hidden: { text: "Text on the page" },
  ai_check: "Is the page showing what it should?",
  agent: "skill-name",
};
const NEW_ARGS_BY_SHAPE: Record<IStepForm["shape"], unknown> = {
  flag: true,
  scalar: "",
  object: {},
};

/** What the palette writes for one form: its keyword and placeholder arguments. */
export function newStepValue(form: IStepForm): IStepValue {
  if (form.keyword === "track") {
    const kind = consoleConfig.value?.trackKinds[0] ?? "kind";
    return {
      keyword: "track",
      args: { kind, title: "${test.data_title}" },
    };
  }
  return {
    keyword: form.keyword,
    args: NEW_ARGS[form.keyword] ?? NEW_ARGS_BY_SHAPE[form.shape],
  };
}

function needsOf(steps: IStepValue[]): ITierNeeds {
  const wanted = steps.map((step) => STEP_NEEDS[step.keyword] ?? {});
  return {
    writes: wanted.some((need) => need.writes === true),
    agent: wanted.some((need) => need.agent === true),
  };
}

function refKey(ref: IBlockRef): string {
  return [
    ref.kind,
    "key" in ref ? ref.key : "",
    "test" in ref ? ref.test : "",
    "step" in ref ? ref.step : "",
  ].join(":");
}

/** The test's tier after steps went in: its own while it satisfies what they need. */
function withTier(text: string, steps: IStepValue[]): string {
  const needs = needsOf(steps);
  const tiers = consoleConfig.value?.tiers ?? [];
  const result = readOutline(text);
  if (
    result.state !== "outline" ||
    tiers.length === 0 ||
    (!needs.writes && !needs.agent)
  ) {
    return text;
  }
  const current = result.outline.header.tier;
  const own = tiers.find((tier) => tier.name === current);
  const tier = tierFor(
    current === "" ? null : current,
    {
      writes: needs.writes || (own !== undefined && !own.readOnly),
      agent: needs.agent,
    },
    tiers
  );
  return tier === current ? text : setHeader(text, "tier", tier);
}

export function useTestBuilder(
  text: Ref<string>,
  problems: Ref<ITestProblem[]>,
  path: Ref<string>
): {
  outline: ComputedRef<IOutlineResult>;
  catalog: IStepCatalog;
  selection: Ref<IBuilderSelection>;
  // The suite a new file gets (from the test's path under tests/).
  suite: ComputedRef<string>;
  // Whether the text can be given a first test (blank, or a header with no tests:).
  canStart: ComputedRef<boolean>;
  editError: Ref<string | null>;
  problemsOf(ref: IBlockRef): ITestProblem[];
  // The check's problems that belong to no block (no line, or a line outside every block).
  unplaced: ComputedRef<ITestProblem[]>;
  edit(change: (current: string) => string): boolean;
  // Steps go in after the selected step (or at the end of the selected test), or at `place`:
  // before the step at that index of that test. True when they went in.
  insertAfterSelection(steps: IStepValue[], place?: IStepPlace): boolean;
} {
  const outline = computed(() => readOutline(text.value));
  const selection = ref<IBuilderSelection>({ test: 0, step: null });
  const editError = ref<string | null>(null);
  const canStart = computed(
    () =>
      outline.value.state === "empty" ||
      (outline.value.state === "error" && canAddFirstTest(text.value))
  );

  const placed = computed(() => {
    const byBlock = new Map<string, ITestProblem[]>();
    const loose: ITestProblem[] = [];
    const result = outline.value;
    for (const problem of problems.value) {
      const block =
        result.state === "outline" && problem.line !== null
          ? blockAtLine(result.outline, problem.line)
          : null;
      if (block === null) {
        loose.push(problem);
      } else {
        byBlock.set(refKey(block), [
          ...(byBlock.get(refKey(block)) ?? []),
          problem,
        ]);
      }
    }
    return { byBlock, loose };
  });

  function problemsOf(block: IBlockRef): ITestProblem[] {
    return placed.value.byBlock.get(refKey(block)) ?? [];
  }

  function edit(change: (current: string) => string): boolean {
    try {
      text.value = change(text.value);
      editError.value = null;
      return true;
    } catch (failure) {
      editError.value = messageOf(failure);
      return false;
    }
  }

  function insertAfterSelection(
    steps: IStepValue[],
    place?: IStepPlace
  ): boolean {
    const [first, ...rest] = steps;
    if (first === undefined) {
      return false;
    }
    const result = outline.value;
    if (result.state === "empty") {
      const tiers = consoleConfig.value?.tiers ?? [];
      const made = edit(() => {
        const seeded = seedText(
          suiteOf(path.value),
          tierFor(null, needsOf(steps), tiers),
          FIRST_TEST_NAME,
          first
        );
        return rest.length === 0 ? seeded : insertSteps(seeded, 0, 1, rest);
      });
      if (made) {
        selection.value = { test: 0, step: steps.length - 1 };
      }
      return made;
    }
    if (result.state === "error") {
      const made = edit((current) => {
        const started = addFirstTest(current, FIRST_TEST_NAME, first);
        return withTier(
          rest.length === 0 ? started : insertSteps(started, 0, 1, rest),
          steps
        );
      });
      if (made) {
        selection.value = { test: 0, step: steps.length - 1 };
      }
      return made;
    }
    const tests = result.outline.tests;
    const hasTest = tests.length > 0;
    const test = Math.min(
      place?.test ?? selection.value.test,
      Math.max(tests.length - 1, 0)
    );
    const length = tests[test]?.steps.length ?? 0;
    const after = place === undefined ? selection.value.step : place.at - 1;
    const at =
      !hasTest || (place === undefined && after === null)
        ? length
        : Math.min(Math.max((after ?? -1) + 1, 0), length);
    const made = edit((current) =>
      withTier(
        insertSteps(
          hasTest ? current : addTest(current, FIRST_TEST_NAME),
          test,
          at,
          steps
        ),
        steps
      )
    );
    if (made) {
      selection.value = { test, step: at + steps.length - 1 };
    }
    return made;
  }

  return {
    outline,
    catalog,
    selection,
    suite: computed(() => suiteOf(path.value)),
    canStart,
    editError,
    problemsOf,
    unplaced: computed(() => placed.value.loose),
    edit,
    insertAfterSelection,
  };
}

export type ITestBuilder = ReturnType<typeof useTestBuilder>;
