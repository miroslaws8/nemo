<script setup lang="ts">
import { STEP_TITLES, TARGET_LOCATOR_KEYS } from "@shared/step-catalog";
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
import { stepIcon } from "@/lib/step-icons";
import RawBlock from "./RawBlock.vue";
import StepFields from "./StepFields.vue";

// One step of a test as a block: its icon and title, the fields of its form (StepFields) or its
// YAML as written (RawBlock, a step with no form), and Move up / Move down / Duplicate / Delete.
// The handle drags it onto another step of the same test. Every change is an edit of the text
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

const selected = computed(
  () =>
    props.builder.selection.value.test === props.test &&
    props.builder.selection.value.step === props.step.index
);
const problems = computed(() =>
  props.builder.problemsOf({
    kind: "step",
    test: props.test,
    step: props.step.index,
  })
);
const title = computed(
  () =>
    props.form?.title ??
    (props.step.keyword === null
      ? "A step"
      : STEP_TITLES[props.step.keyword] ?? props.step.keyword)
);
const stepName = computed(() => props.step.modifiers.name ?? "");

function select(): void {
  props.builder.selection.value = {
    test: props.test,
    step: props.step.index,
  };
}

function moveTo(from: number, to: number): void {
  if (to < 0 || to >= props.count || to === from) {
    return;
  }
  if (props.builder.edit((text) => moveStep(text, props.test, from, to))) {
    props.builder.selection.value = { test: props.test, step: to };
  }
}

function duplicate(): void {
  const at = props.step.index + 1;
  if (
    props.builder.edit((text) =>
      duplicateStep(text, props.test, props.step.index)
    )
  ) {
    props.builder.selection.value = { test: props.test, step: at };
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
    role="group"
    :aria-label="`Step ${step.index + 1}: ${title}`"
    class="space-y-2 rounded-md border bg-card p-3"
    :class="[
      problems.length > 0 ? 'border-fail' : selected ? 'border-ring' : '',
      selected ? 'ring-ring/50 ring-2' : '',
      over ? 'bg-muted' : '',
    ]"
    data-builder="step"
    :data-test="test"
    :data-step="step.index"
    :data-keyword="step.keyword ?? ''"
    :data-selected="selected"
    @click="select"
    @focusin="select"
    @mouseenter="hover(true)"
    @mouseleave="hover(false)"
    @dragover="allowDrop"
    @dragleave="over = false"
    @drop="drop"
  >
    <div class="flex items-center gap-2">
      <span
        class="cursor-grab text-muted-foreground"
        draggable="true"
        role="img"
        aria-label="Drag to move the step"
        data-builder="drag-handle"
        @dragstart="startDrag"
      >
        <GripVerticalIcon class="size-4" aria-hidden="true" />
      </span>
      <component
        :is="stepIcon(step.keyword)"
        class="size-4 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <span class="min-w-0 flex-1 truncate text-sm font-medium">{{
        title
      }}</span>
      <span
        v-if="form === null"
        class="text-xs whitespace-nowrap text-muted-foreground"
        >kept as written</span
      >
      <div class="flex shrink-0 items-center">
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Move up"
          title="Move up"
          :disabled="step.index === 0"
          data-builder="move-up"
          @click.stop="moveTo(step.index, step.index - 1)"
        >
          <ArrowUpIcon aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Move down"
          title="Move down"
          :disabled="step.index === count - 1"
          data-builder="move-down"
          @click.stop="moveTo(step.index, step.index + 1)"
        >
          <ArrowDownIcon aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Duplicate"
          title="Duplicate"
          data-builder="duplicate"
          @click.stop="duplicate"
        >
          <CopyIcon aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Delete"
          title="Delete"
          data-builder="delete"
          @click.stop="remove"
        >
          <Trash2Icon aria-hidden="true" />
        </Button>
      </div>
    </div>

    <template v-if="form !== null">
      <StepFields
        :form="form"
        :args="step.args"
        @field="setField"
        @retarget="retarget"
      />
      <div class="flex items-center gap-2">
        <Label
          :for="`step-name-${test}-${step.index}`"
          class="text-xs text-muted-foreground"
          >Step name <span class="text-faint">(optional)</span></Label
        >
        <Input
          :id="`step-name-${test}-${step.index}`"
          :key="`name:${stepName}:${nameNonce}`"
          :model-value="stepName"
          class="flex-1"
          data-field="name"
          @change="commitName"
        />
      </div>
    </template>
    <RawBlock
      v-else
      :text="step.text"
      :label="`The YAML of step ${step.index + 1}`"
      @apply="applyRaw"
    />

    <ul v-if="problems.length > 0" class="space-y-0.5" data-builder="problems">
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
