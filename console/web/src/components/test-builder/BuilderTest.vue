<script setup lang="ts">
import { formFor } from "@shared/step-catalog";
import { removeTest, renameTest, replaceRaw } from "@shared/test-blocks";
import type { IOutlineTest } from "@shared/types";
import { PlusIcon, Trash2Icon } from "@lucide/vue";
import { computed } from "vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ITestBuilder } from "@/composables/useTestBuilder";
import type { IStepPlace } from "@/types";
import RawBlock from "./RawBlock.vue";
import StepBlock from "./StepBlock.vue";

// One test of the file: its name, the parts of it the builder keeps as written (timeout, skip…),
// and its steps as one-line blocks, with "+ step here" between them and after the last (on hover
// or focus): `insert` asks for the add menu at that place.

const props = defineProps<{
  builder: ITestBuilder;
  test: IOutlineTest;
  // The file has more tests: this one may be deleted.
  deletable: boolean;
}>();
const emit = defineEmits<{ insert: [place: IStepPlace] }>();

const selected = computed(
  () =>
    props.builder.selection.value.test === props.test.index &&
    props.builder.selection.value.step === null
);
const problems = computed(() =>
  props.builder.problemsOf({ kind: "test", test: props.test.index })
);
const rawParts = computed(() => {
  const result = props.builder.outline.value;
  return result.state === "outline"
    ? result.outline.raw.filter((part) =>
        part.key.startsWith(`tests.${props.test.index}.`)
      )
    : [];
});

function select(): void {
  props.builder.selection.value = { test: props.test.index, step: null };
}

function rename(event: Event): void {
  const name =
    event.target instanceof HTMLInputElement ? event.target.value.trim() : "";
  if (name !== "" && name !== props.test.name) {
    props.builder.edit((text) => renameTest(text, props.test.index, name));
  }
}

function remove(): void {
  const index = props.test.index;
  if (props.builder.edit((text) => removeTest(text, index))) {
    props.builder.selection.value = {
      test: Math.max(index - 1, 0),
      step: null,
    };
  }
}
</script>

<template>
  <section
    class="space-y-1"
    :aria-label="`Test ${test.index + 1}: ${test.name}`"
    data-builder="test"
    :data-test="test.index"
  >
    <div
      class="flex items-center gap-1 rounded-md border px-1"
      :class="
        problems.length > 0
          ? 'border-fail'
          : selected && deletable
          ? 'border-ring/70'
          : 'border-transparent'
      "
    >
      <Input
        :key="`name:${test.name}`"
        :model-value="test.name"
        class="h-8 flex-1 border-transparent bg-transparent font-medium shadow-none hover:border-input focus-visible:border-ring dark:bg-transparent"
        :aria-label="`Name of test ${test.index + 1}`"
        data-field="test-name"
        @change="rename"
        @focusin="select"
      />
      <Button
        v-if="deletable"
        variant="ghost"
        size="icon-xs"
        aria-label="Delete the test"
        title="Delete the test"
        data-builder="delete-test"
        @click="remove"
      >
        <Trash2Icon aria-hidden="true" />
      </Button>
    </div>
    <ul v-if="problems.length > 0" class="space-y-0.5 px-2">
      <li
        v-for="(problem, index) in problems"
        :key="index"
        class="text-xs"
        :class="problem.severity === 'error' ? 'text-fail' : 'text-flaky'"
      >
        {{ problem.message }}
      </li>
    </ul>

    <RawBlock
      v-for="part in rawParts"
      :key="part.key"
      :text="part.text"
      :label="`The YAML of ${part.key.split('.').slice(2).join('.')}`"
      @apply="(raw) => builder.edit((text) => replaceRaw(text, part.key, raw))"
    />

    <ol :aria-label="`Steps of ${test.name}`">
      <template v-for="step in test.steps" :key="step.index">
        <li
          v-if="step.index > 0"
          role="none"
          class="group/between relative h-1.5"
        >
          <button
            type="button"
            class="pointer-events-none absolute top-1/2 left-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full border bg-background px-2 py-px text-xs text-muted-foreground opacity-0 transition-opacity group-hover/between:pointer-events-auto group-hover/between:opacity-100 hover:text-foreground focus-visible:pointer-events-auto focus-visible:opacity-100"
            :aria-label="`Add a step before step ${step.index + 1}`"
            data-builder="insert-here"
            :data-at="step.index"
            @click="emit('insert', { test: test.index, at: step.index })"
          >
            <PlusIcon class="size-3" aria-hidden="true" />
            step here
          </button>
        </li>
        <StepBlock
          :builder="builder"
          :test="test.index"
          :step="step"
          :count="test.steps.length"
          :form="formFor(builder.catalog, step)"
        />
      </template>
      <li
        v-if="test.steps.length > 0"
        role="none"
        class="group/between relative h-1.5"
      >
        <button
          type="button"
          class="pointer-events-none absolute top-1/2 left-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full border bg-background px-2 py-px text-xs text-muted-foreground opacity-0 transition-opacity group-hover/between:pointer-events-auto group-hover/between:opacity-100 hover:text-foreground focus-visible:pointer-events-auto focus-visible:opacity-100"
          aria-label="Add a step at the end of the test"
          data-builder="insert-here"
          :data-at="test.steps.length"
          @click="emit('insert', { test: test.index, at: test.steps.length })"
        >
          <PlusIcon class="size-3" aria-hidden="true" />
          step here
        </button>
      </li>
    </ol>
    <p
      v-if="test.steps.length === 0"
      class="px-2 text-sm text-muted-foreground"
    >
      No steps yet: add one from below.
    </p>
  </section>
</template>
