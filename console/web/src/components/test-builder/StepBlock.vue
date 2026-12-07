<script setup lang="ts">
import {
  STEP_INFO,
  stepSummary,
  stepTone,
  TARGET_LOCATOR_KEYS,
} from "@shared/step-catalog";
import {
  duplicateStep,
  moveStep,
  removeStep,
  replaceStep,
  setStepField,
} from "@shared/test-blocks";
import type { IOutlineStep, IStepForm } from "@shared/types";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CircleAlertIcon,
  CircleHelpIcon,
  CopyIcon,
  GripVerticalIcon,
  Trash2Icon,
} from "@lucide/vue";
import { computed, inject, ref } from "vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RECORDING_HIGHLIGHT } from "@/composables/useRecording";
import type { ITestBuilder } from "@/composables/useTestBuilder";
import { STEP_TONE_CLASSES, stepIcon } from "@/lib/step-icons";
import RawBlock from "./RawBlock.vue";
import StepFields from "./StepFields.vue";

// One step of a test as one line: its number, its icon, its short name and what it does in a few
// words (`button "Open menu" · in the menu`), and on hover or selection What is this step / Move
// up / Move down / Delete. Only the selected step opens (a click, or Enter on its line) to its form
// (StepFields), or to its YAML as written when it has no form (RawBlock), with Duplicate and its
// name. Its handle drags it onto another step of the same test. Every change is an edit of the text
// through the builder; the block holds no state of its own.

const props = defineProps<{
  builder: ITestBuilder;
  test: number;
  step: IOutlineStep;
  // How many steps the test has, for Move down.
  count: number;
  // The form it is shown in; null: a raw block.
  form: IStepForm | null;
}>();

const DRAG_TYPE = "application/x-qa-step";
const RAW_LABEL = "YAML block";
const root = ref<HTMLElement | null>(null);
const over = ref(false);
const nameNonce = ref(0);

// While a recording goes, hovering a block outlines its element on the recording's screen.
const highlight = inject(RECORDING_HIGHLIGHT, null);
const TARGET_KEYS: ReadonlySet<string> = new Set([
  ...TARGET_LOCATOR_KEYS,
  "name",
  "exact",
]);
const target = computed((): Record<string, unknown> | null => {
  const args: unknown = props.step.args;
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return null;
  }
  const entries = Object.entries(args).filter(([key]) => TARGET_KEYS.has(key));
  return entries.some(([key]) => TARGET_LOCATOR_KEYS.includes(key))
    ? Object.fromEntries(entries)
    : null;
});

function hover(entering: boolean): void {
  if (highlight !== null && target.value !== null) {
    highlight(entering ? target.value : null);
  }
}

const selection = computed(() => props.builder.selection.value);
const selected = computed(
  () =>
    selection.value.test === props.test &&
    selection.value.step === props.step.index
);
const open = computed(() => selected.value && selection.value.open === true);
// The line Tab lands on: the selected step's, or the first step's while its test has none selected.
const tabbable = computed(
  () =>
    selected.value ||
    (selection.value.step === null &&
      selection.value.test === props.test &&
      props.step.index === 0)
);
const help = computed(() => open.value && selection.value.help === true);
const problems = computed(() =>
  props.builder.problemsOf({
    kind: "step",
    test: props.test,
    step: props.step.index,
  })
);
const info = computed(() =>
  props.step.keyword === null ? undefined : STEP_INFO[props.step.keyword]
);
// A step the builder knows by name says it even when its form cannot show it (a target with `in`,
// a `when`); anything else with no form (a template call, `repeat`) is a YAML block.
const known = computed(
  () =>
    info.value !== undefined ||
    (props.form !== null && props.step.keyword !== null)
);
const kind = computed(() =>
  known.value ? info.value?.short ?? props.step.keyword ?? RAW_LABEL : RAW_LABEL
);
const summary = computed(() =>
  stepSummary(known.value ? props.step : { ...props.step, keyword: null })
);
const toneClass = computed(
  () => STEP_TONE_CLASSES[stepTone(known.value ? props.step.keyword : null)]
);
const stepName = computed(() => props.step.modifiers.name ?? "");
const lineLabel = computed(
  () =>
    `Step ${props.step.index + 1}: ${info.value?.title ?? kind.value}${
      summary.value === "" ? "" : `, ${summary.value}`
    }`
);

function choose(flags: { open: boolean; help: boolean }): void {
  props.builder.selection.value = {
    test: props.test,
    step: props.step.index,
    ...flags,
  };
}

// Tab lands on the first step's line while no step is selected: that step becomes the selected one.
function focused(): void {
  if (selection.value.step === null) {
    choose({ open: false, help: false });
  }
}

function toggle(): void {
  choose(
    open.value ? { open: false, help: false } : { open: true, help: false }
  );
}

function explain(): void {
  choose({ open: true, help: !help.value });
}

function moveTo(from: number, to: number): void {
  if (to < 0 || to >= props.count || to === from) {
    return;
  }
  const keep = { open: open.value, help: help.value };
  if (props.builder.edit((text) => moveStep(text, props.test, from, to))) {
    props.builder.selection.value = { test: props.test, step: to, ...keep };
  }
}

function duplicate(): void {
  const at = props.step.index + 1;
  if (
    props.builder.edit((text) =>
      duplicateStep(text, props.test, props.step.index)
    )
  ) {
    props.builder.selection.value = { test: props.test, step: at, open: true };
  }
}

function remove(): void {
  const index = props.step.index;
  if (props.builder.edit((text) => removeStep(text, props.test, index))) {
    props.builder.selection.value = {
      test: props.test,
      step: index > 0 ? index - 1 : null,
    };
  }
}

function setField(path: string, value: unknown): void {
  props.builder.edit((text) =>
    setStepField(text, props.test, props.step.index, path, value)
  );
}

function retarget(args: Record<string, unknown>): void {
  const keyword = props.step.keyword;
  if (keyword === null) {
    return;
  }
  props.builder.edit((text) =>
    replaceStep(text, props.test, props.step.index, {
      keyword,
      args,
      modifiers: props.step.modifiers,
    })
  );
}

function applyRaw(rawText: string): void {
  props.builder.edit((text) =>
    replaceStep(text, props.test, props.step.index, rawText)
  );
}

function commitName(event: Event): void {
  const next =
    event.target instanceof HTMLInputElement ? event.target.value.trim() : "";
  setField("name", next === "" ? undefined : next);
  nameNonce.value += 1;
}

function startDrag(event: DragEvent): void {
  if (event.dataTransfer === null) {
    return;
  }
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData(DRAG_TYPE, `${props.test}:${props.step.index}`);
  if (root.value !== null) {
    event.dataTransfer.setDragImage(root.value, 16, 16);
  }
}

function allowDrop(event: DragEvent): void {
  if (event.dataTransfer?.types.includes(DRAG_TYPE) === true) {
    event.preventDefault();
    over.value = true;
  }
}

function drop(event: DragEvent): void {
  over.value = false;
  const [test, from] = (event.dataTransfer?.getData(DRAG_TYPE) ?? "")
    .split(":")
    .map(Number);
  if (test !== props.test || from === undefined || Number.isNaN(from)) {
    return;
  }
  event.preventDefault();
  moveTo(from, props.step.index);
}
</script>

<template>
  <li
    ref="root"
    class="group/step rounded-md border"
    :class="[
      problems.length > 0
        ? 'border-fail'
        : selected
        ? 'border-ring/70'
        : 'border-transparent',
      selected ? 'bg-background shadow-xs' : '',
      over ? 'bg-muted' : '',
    ]"
    data-builder="step"
    :data-test="test"
    :data-step="step.index"
    :data-keyword="step.keyword ?? ''"
    :data-selected="selected"
    :data-open="open"
    @mouseenter="hover(true)"
    @mouseleave="hover(false)"
    @dragover="allowDrop"
    @dragleave="over = false"
    @drop="drop"
  >
    <div
      class="flex items-center gap-1 rounded-md pr-1"
      :class="selected ? '' : 'hover:bg-muted'"
    >
      <span
        class="-mr-1.5 flex w-3.5 shrink-0 cursor-grab justify-center self-stretch text-muted-foreground opacity-0 transition-opacity group-hover/step:opacity-100"
        draggable="true"
        role="img"
        aria-label="Drag to move the step"
        data-builder="drag-handle"
        @dragstart="startDrag"
      >
        <GripVerticalIcon class="size-3.5 self-center" aria-hidden="true" />
      </span>
      <button
        type="button"
        class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        :tabindex="tabbable ? 0 : -1"
        :aria-expanded="open"
        :aria-label="lineLabel"
        data-builder="step-line"
        @focus="focused"
        @click="toggle"
      >
        <span
          class="w-4 shrink-0 text-right text-xs text-muted-foreground tabular-nums"
          aria-hidden="true"
          >{{ step.index + 1 }}</span
        >
        <span
          class="grid size-5 shrink-0 place-items-center rounded bg-muted"
          aria-hidden="true"
        >
          <component
            :is="stepIcon(step.keyword)"
            class="size-3.5"
            :class="toneClass"
          />
        </span>
        <span
          class="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-baseline sm:gap-2"
        >
          <span
            class="truncate text-sm font-medium sm:w-32 sm:shrink-0"
            data-builder="step-kind"
            >{{ kind }}</span
          >
          <span
            class="min-w-0 truncate font-mono text-xs text-muted-foreground"
            data-builder="step-summary"
            >{{ summary }}</span
          >
        </span>
        <CircleAlertIcon
          v-if="problems.length > 0"
          class="size-3.5 shrink-0 text-fail"
          aria-label="Has a problem"
        />
      </button>
      <div
        class="flex shrink-0 items-center transition-opacity"
        :class="
          selected
            ? ''
            : 'opacity-0 group-hover/step:opacity-100 focus-within:opacity-100'
        "
      >
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="What is this step?"
          title="What is this step?"
          :aria-pressed="help"
          :tabindex="selected ? 0 : -1"
          data-builder="help"
          @click="explain"
        >
          <CircleHelpIcon aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Move up"
          title="Move up"
          :disabled="step.index === 0"
          :tabindex="selected ? 0 : -1"
          data-builder="move-up"
          @click="moveTo(step.index, step.index - 1)"
        >
          <ArrowUpIcon aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Move down"
          title="Move down"
          :disabled="step.index === count - 1"
          :tabindex="selected ? 0 : -1"
          data-builder="move-down"
          @click="moveTo(step.index, step.index + 1)"
        >
          <ArrowDownIcon aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Delete"
          title="Delete"
          :tabindex="selected ? 0 : -1"
          data-builder="delete"
          @click="remove"
        >
          <Trash2Icon aria-hidden="true" />
        </Button>
      </div>
    </div>

    <div
      v-if="open"
      class="space-y-3 px-2 pt-1 pb-3 sm:pl-[3.25rem]"
      data-builder="step-form"
    >
      <div
        v-if="help"
        class="space-y-1 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground"
        data-builder="step-help"
      >
        <p>
          <span class="font-medium text-foreground">{{
            info?.title ?? kind
          }}</span
          >.
          {{
            info?.about ??
            (form === null
              ? "The builder has no form for this step: change its YAML here, kept as written."
              : "A step the console has no words for yet: docs/guide.md → Steps says what it does.")
          }}
        </p>
        <p v-if="info !== undefined" class="font-mono">{{ info.example }}</p>
      </div>
      <template v-if="form !== null">
        <StepFields
          :form="form"
          :args="step.args"
          @field="setField"
          @retarget="retarget"
        />
        <div class="flex flex-wrap items-center gap-2">
          <Label
            :for="`step-name-${test}-${step.index}`"
            class="text-xs text-muted-foreground"
            >Step name <span class="text-faint">(optional)</span></Label
          >
          <Input
            :id="`step-name-${test}-${step.index}`"
            :key="`name:${stepName}:${nameNonce}`"
            :model-value="stepName"
            class="h-8 min-w-40 flex-1"
            data-field="name"
            @change="commitName"
          />
          <Button
            variant="ghost"
            size="sm"
            data-builder="duplicate"
            @click="duplicate"
          >
            <CopyIcon aria-hidden="true" />
            Duplicate
          </Button>
        </div>
      </template>
      <template v-else>
        <p class="text-xs text-muted-foreground">
          Kept as written: the builder has no form for it.
        </p>
        <RawBlock
          :text="step.text"
          :label="`The YAML of step ${step.index + 1}`"
          @apply="applyRaw"
        />
        <Button
          variant="ghost"
          size="sm"
          data-builder="duplicate"
          @click="duplicate"
        >
          <CopyIcon aria-hidden="true" />
          Duplicate
        </Button>
      </template>
    </div>

    <ul
      v-if="problems.length > 0"
      class="space-y-0.5 px-2 pb-2 sm:pl-[3.25rem]"
      data-builder="problems"
    >
      <li
        v-for="(problem, index) in problems"
        :key="index"
        class="text-xs"
        :class="problem.severity === 'error' ? 'text-fail' : 'text-flaky'"
      >
        {{ problem.message }}
      </li>
    </ul>
  </li>
</template>
