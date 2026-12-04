<script setup lang="ts">
import { addTest, replaceRaw, setHeader } from "@shared/test-blocks";
import type { IStepForm } from "@shared/types";
import { PlusIcon } from "@lucide/vue";
import { computed, useId } from "vue";
import NoteBanner from "@/components/NoteBanner.vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { newStepValue } from "@/composables/useTestBuilder";
import type { ITestBuilder } from "@/composables/useTestBuilder";
import { consoleConfig } from "@/state/config";
import BuilderTest from "./BuilderTest.vue";
import RawBlock from "./RawBlock.vue";
import StepPalette from "./StepPalette.vue";

// The test file as blocks (the editor's Builder tab): the header (suite, tier, tags), the parts it
// keeps as written, each test with its steps, and the palette that adds a step after the selected
// one. A blank file, or a header with no tests, offers the palette alone: the first block makes
// the first test. A file that is not YAML shows only where it is wrong.

const props = defineProps<{ builder: ITestBuilder }>();
const ids = { suite: useId(), tier: useId(), tags: useId() };

const outline = computed(() => {
  const result = props.builder.outline.value;
  return result.state === "outline" ? result.outline : null;
});
const failure = computed(() => {
  const result = props.builder.outline.value;
  return result.state === "error" ? result : null;
});
const tiers = computed(() => {
  const named = consoleConfig.value?.tiers.map((tier) => tier.name) ?? [];
  const current = outline.value?.header.tier ?? "";
  return current === "" || named.includes(current)
    ? named
    : [...named, current];
});
const fileRaw = computed(
  () =>
    outline.value?.raw.filter((part) => !part.key.startsWith("tests.")) ?? []
);
const headerProblems = computed(() =>
  props.builder.problemsOf({ kind: "header" })
);
const paletteLabel = computed(() => {
  const selection = props.builder.selection.value;
  return outline.value === null
    ? "Add the first step"
    : selection.step === null
    ? "Add a step at the end of the test"
    : "Add a step after the selected one";
});

function inputText(event: Event): string {
  return event.target instanceof HTMLInputElement ? event.target.value : "";
}

function setSuite(event: Event): void {
  const suite = inputText(event).trim();
  if (suite !== "" && suite !== outline.value?.header.suite) {
    props.builder.edit((text) => setHeader(text, "suite", suite));
  }
}

function setTier(tier: string): void {
  if (tier !== outline.value?.header.tier) {
    props.builder.edit((text) => setHeader(text, "tier", tier));
  }
}

function setTags(event: Event): void {
  const tags = inputText(event)
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag !== "");
  const current = outline.value?.header.tags ?? [];
  if (tags.join("\n") !== current.join("\n")) {
    props.builder.edit((text) => setHeader(text, "tags", tags));
  }
}

function addNewTest(): void {
  const next = outline.value?.tests.length ?? 0;
  if (props.builder.edit((text) => addTest(text, "A new test"))) {
    props.builder.selection.value = { test: next, step: null };
  }
}

function add(form: IStepForm): void {
  props.builder.insertAfterSelection([newStepValue(form)]);
}
</script>

<template>
  <div class="space-y-4" data-builder="root">
    <NoteBanner v-if="builder.editError.value !== null" tone="fail" alert>{{
      builder.editError.value
    }}</NoteBanner>

    <template v-if="failure !== null">
      <template v-if="builder.canStart.value">
        <p class="text-sm text-muted-foreground">
          This file has no tests yet. Add its first step; what is written stays
          as it is.
        </p>
        <StepPalette
          :forms="builder.catalog.palette"
          :label="paletteLabel"
          @add="add"
        />
      </template>
      <NoteBanner v-else tone="fail" data-builder="error">
        <template v-if="failure.line !== null">
          The YAML has an error at line {{ failure.line }}: fix it in the YAML
          tab.
          <span class="text-muted-foreground">{{ failure.message }}</span>
        </template>
        <template v-else>
          {{ failure.message
          }}{{
            failure.message.includes("YAML tab")
              ? ""
              : ": fix it in the YAML tab."
          }}
        </template>
      </NoteBanner>
    </template>

    <template v-else-if="outline === null">
      <p class="text-sm text-muted-foreground">
        A new test starts with its first step.
      </p>
      <StepPalette
        :forms="builder.catalog.palette"
        :label="paletteLabel"
        @add="add"
      />
    </template>

    <template v-else>
      <section
        class="space-y-3 rounded-lg border p-3"
        :class="headerProblems.length > 0 ? 'border-fail' : ''"
        aria-label="Suite"
        data-builder="header"
      >
        <div class="grid gap-3 sm:grid-cols-[1fr_auto]">
          <div class="space-y-1">
            <Label :for="ids.suite" class="text-xs text-muted-foreground"
              >Suite</Label
            >
            <Input
              :id="ids.suite"
              :key="`suite:${outline.header.suite}`"
              :model-value="outline.header.suite"
              data-field="suite"
              @change="setSuite"
            />
          </div>
          <div class="space-y-1">
            <Label :for="ids.tier" class="text-xs text-muted-foreground"
              >Tier</Label
            >
            <Select
              :model-value="outline.header.tier"
              @update:model-value="setTier(String($event))"
            >
              <SelectTrigger :id="ids.tier" class="w-40" data-field="tier">
                <SelectValue placeholder="A tier" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="tier in tiers" :key="tier" :value="tier">{{
                  tier
                }}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <div class="space-y-1">
          <Label :for="ids.tags" class="text-xs text-muted-foreground"
            >Tags (separated by commas)</Label
          >
          <Input
            :id="ids.tags"
            :key="`tags:${outline.header.tags.join(',')}`"
            :model-value="outline.header.tags.join(', ')"
            data-field="tags"
            @change="setTags"
          />
        </div>
        <ul v-if="headerProblems.length > 0" class="space-y-0.5">
          <li
            v-for="(problem, index) in headerProblems"
            :key="index"
            class="text-xs"
            :class="problem.severity === 'error' ? 'text-fail' : 'text-flaky'"
          >
            {{ problem.message }}
          </li>
        </ul>
        <RawBlock
          v-for="part in fileRaw"
          :key="part.key"
          :text="part.text"
          :label="`The YAML of ${part.key}`"
          @apply="
            (raw) => builder.edit((text) => replaceRaw(text, part.key, raw))
          "
        />
      </section>

      <BuilderTest
        v-for="test in outline.tests"
        :key="test.index"
        :builder="builder"
        :test="test"
        :deletable="outline.tests.length > 1"
      />
      <p
        v-if="outline.tests.length === 0"
        class="text-sm text-muted-foreground"
      >
        No tests yet: add a step to make the first one.
      </p>

      <StepPalette
        :forms="builder.catalog.palette"
        :label="paletteLabel"
        @add="add"
      >
        <Button
          size="sm"
          variant="ghost"
          data-builder="add-test"
          @click="addNewTest"
        >
          <PlusIcon aria-hidden="true" />
          Add a test
        </Button>
      </StepPalette>
    </template>
  </div>
</template>
