<script setup lang="ts">
import { formFor } from "@shared/step-catalog";
import { removeTest, renameTest, replaceRaw } from "@shared/test-blocks";
import type { IOutlineTest } from "@shared/types";
import { Trash2Icon } from "@lucide/vue";
import { computed } from "vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ITestBuilder } from "@/composables/useTestBuilder";
import RawBlock from "./RawBlock.vue";
import StepBlock from "./StepBlock.vue";

// One test of the file: its name, the parts of it the builder keeps as written (timeout, skip…),
// and its steps as blocks.

const props = defineProps<{
  builder: ITestBuilder;
  test: IOutlineTest;
  // The file has more tests: this one may be deleted.
  deletable: boolean;
}>();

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
    class="space-y-3 rounded-lg border p-3"
    :class="[
      problems.length > 0 ? 'border-fail' : selected ? 'border-ring' : '',
    ]"
    :aria-label="`Test ${test.index + 1}: ${test.name}`"
    data-builder="test"
    :data-test="test.index"
    @click="select"
  >
    <div class="flex items-center gap-2">
      <Input
        :key="`name:${test.name}`"
        :model-value="test.name"
        class="flex-1 font-medium"
        :aria-label="`Name of test ${test.index + 1}`"
        data-field="test-name"
        @change="rename"
        @focusin="select"
      />
      <Button
        v-if="deletable"
        variant="ghost"
        size="icon-sm"
        aria-label="Delete the test"
        title="Delete the test"
        data-builder="delete-test"
        @click.stop="remove"
      >
        <Trash2Icon aria-hidden="true" />
      </Button>
    </div>
    <ul v-if="problems.length > 0" class="space-y-0.5">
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

    <ol class="space-y-2" :aria-label="`Steps of ${test.name}`">
      <StepBlock
        v-for="step in test.steps"
        :key="step.index"
        :builder="builder"
        :test="test.index"
        :step="step"
        :count="test.steps.length"
        :form="formFor(builder.catalog, step)"
      />
    </ol>
    <p v-if="test.steps.length === 0" class="text-sm text-muted-foreground">
      No steps yet: add one from below.
    </p>
  </section>
</template>
