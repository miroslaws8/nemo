<script setup lang="ts">
import {
  applyCheck,
  applyRecordedStep,
  DATA_TITLE,
  finishRecording,
  recordingPlace,
} from "@shared/recorded-steps";
import {
  addTest,
  replaceRaw,
  setHeader,
  setStepField,
} from "@shared/test-blocks";
import type {
  IRecordedChange,
  IRecordingMessage,
  IRecordingPlace,
  IStepForm,
  IStepValue,
} from "@shared/types";
import { CircleDotIcon, PlusIcon } from "@lucide/vue";
import { computed, provide, ref, useId } from "vue";
import DisabledReason from "@/components/DisabledReason.vue";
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
import { RECORDING_HIGHLIGHT, useRecording } from "@/composables/useRecording";
import { newStepValue } from "@/composables/useTestBuilder";
import type { ITestBuilder } from "@/composables/useTestBuilder";
import { mayStartRuns } from "@/state/access";
import { consoleConfig } from "@/state/config";
import type { IPickedElement, IRecordingNote } from "@/types";
import BuilderTest from "./BuilderTest.vue";
import CheckChoice from "./CheckChoice.vue";
import RawBlock from "./RawBlock.vue";
import RecordDialog from "./RecordDialog.vue";
import RecorderScreen from "./RecorderScreen.vue";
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

// Recording (Builder → Record): the steps the person does on the live site go in after the selected
// block; a recording ends with the error check every test needs.

const MAX_NOTICES = 5;
const recordOpen = ref(false);
const checkMode = ref(false);
const place = ref<IRecordingPlace | null>(null);
const notices = ref<string[]>([]);
const notes = ref<IRecordingNote[]>([]);
const picked = ref<IPickedElement | null>(null);
const lastFill = ref<{ test: number; step: number } | null>(null);
const ending = ref<string | null>(null);
const recording = useRecording(receive);

const recordingOn = computed(
  () =>
    recording.state.value === "starting" ||
    recording.state.value === "recording"
);
const recordReason = computed((): string | null => {
  const info = consoleConfig.value?.recording;
  if (info === undefined || !info.available) {
    return info?.reason ?? "Recording is off on this console.";
  }
  const permission = mayStartRuns();
  return permission.allowed ? null : permission.reason;
});
const startPath = computed(() => {
  const test = outline.value?.tests[props.builder.selection.value.test];
  const gotos =
    test?.steps.filter(
      (step) => step.keyword === "goto" && typeof step.args === "string"
    ) ?? [];
  const last = gotos.at(-1)?.args;
  return typeof last === "string" && last.startsWith("/") ? last : "/";
});

provide(RECORDING_HIGHLIGHT, (target) => {
  if (recording.state.value === "recording") {
    recording.send({ type: "highlight", target });
  }
});

function context(): {
  suite: string;
  tiers: NonNullable<typeof consoleConfig.value>["tiers"];
  trackKinds: string[];
} {
  return {
    suite: outline.value?.header.suite ?? props.builder.suite.value,
    tiers: consoleConfig.value?.tiers ?? [],
    trackKinds: consoleConfig.value?.trackKinds ?? [],
  };
}

function record(
  apply: (text: string, at: IRecordingPlace) => IRecordedChange
): IRecordedChange | null {
  const at = place.value;
  if (at === null) {
    return null;
  }
  const result: { change: IRecordedChange | null } = { change: null };
  const applied = props.builder.edit((text) => {
    const change = apply(text, at);
    result.change = change;
    return change.text;
  });
  const change = result.change;
  if (!applied || change === null) {
    return null;
  }
  place.value = change.place;
  if (change.place.after !== null) {
    props.builder.selection.value = {
      test: change.place.test,
      step: change.place.after,
    };
  }
  return change;
}

function addCheck(step: IStepValue): void {
  record((text, at) => applyCheck(text, at, step, context()));
}

function receive(message: IRecordingMessage): void {
  if (message.type === "step") {
    const change = record((text, at) =>
      applyRecordedStep(text, at, message, context())
    );
    if (change === null) {
      return;
    }
    for (const note of change.notes) {
      notes.value.push({
        text: note,
        fill: note.includes(DATA_TITLE) ? lastFill.value : null,
      });
    }
    if (message.step.keyword === "fill" && change.place.after !== null) {
      lastFill.value = { test: change.place.test, step: change.place.after };
    }
    return;
  }
  if (message.type === "picked") {
    picked.value = {
      target: message.target,
      words: message.words,
      fragile: message.fragile,
      text: message.text,
      path: message.path,
    };
    return;
  }
  if (message.type === "notice" || message.type === "failed") {
    const text = message.type === "notice" ? message.text : message.message;
    notices.value = [...notices.value, text].slice(-MAX_NOTICES);
    return;
  }
  if (message.type === "ended") {
    const at = place.value;
    if (at !== null) {
      props.builder.edit((text) => finishRecording(text, at));
    }
    place.value = null;
    checkMode.value = false;
    picked.value = null;
    ending.value = message.reason === "stopped" ? null : message.message;
  }
}

async function startRecording(env: string, path: string): Promise<void> {
  const selection = props.builder.selection.value;
  notices.value = [];
  notes.value = [];
  lastFill.value = null;
  ending.value = null;
  place.value = recordingPlace(selection.test, selection.step);
  await recording.start(env, path);
  if (recording.state.value === "recording") {
    recordOpen.value = false;
  } else {
    place.value = null;
  }
}

function useDataTitle(note: IRecordingNote): void {
  const fill = note.fill;
  if (fill === null) {
    return;
  }
  if (
    props.builder.edit((text) =>
      setStepField(text, fill.test, fill.step, "fill.value", DATA_TITLE)
    )
  ) {
    notes.value = notes.value.filter((kept) => kept !== note);
  }
}

function chooseCheck(step: IStepValue): void {
  picked.value = null;
  addCheck(step);
}
</script>

<template>
  <div
    :class="
      recordingOn && recording.started.value !== null
        ? 'grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]'
        : ''
    "
  >
    <div
      v-if="recordingOn && recording.started.value !== null"
      class="order-first lg:order-last"
    >
      <div class="space-y-2 lg:sticky lg:top-4">
        <RecorderScreen
          v-model:check-mode="checkMode"
          :started="recording.started.value"
          :frame="recording.frame.value"
          :page="recording.page.value"
          :notices="notices"
          @input="recording.send"
          @stop="recording.stop"
          @no-errors="addCheck({ keyword: 'expect_no_errors', args: true })"
          @fits-width="addCheck({ keyword: 'expect_fits_width', args: true })"
          @ai-look="
            (words) => addCheck({ keyword: 'agent', args: { do: [words] } })
          "
        />
        <NoteBanner v-if="recording.failure.value !== null" tone="fail" alert>{{
          recording.failure.value
        }}</NoteBanner>
      </div>
    </div>
    <div class="space-y-4" data-builder="root">
      <NoteBanner v-if="ending !== null" tone="flaky" alert
        >The recording ended: {{ ending }}</NoteBanner
      >
      <ul v-if="notes.length > 0" class="space-y-1" data-builder="record-notes">
        <li
          v-for="(note, index) in notes"
          :key="index"
          class="flex flex-wrap items-center gap-2 text-sm"
        >
          <span class="text-flaky">{{ note.text }}</span>
          <Button
            v-if="note.fill !== null"
            size="xs"
            variant="outline"
            @click="useDataTitle(note)"
            >Use {{ DATA_TITLE }}</Button
          >
          <Button
            size="xs"
            variant="ghost"
            @click="notes = notes.filter((kept) => kept !== note)"
            >Dismiss</Button
          >
        </li>
      </ul>
      <NoteBanner v-if="builder.editError.value !== null" tone="fail" alert>{{
        builder.editError.value
      }}</NoteBanner>

      <template v-if="failure !== null">
        <template v-if="builder.canStart.value">
          <p class="text-sm text-muted-foreground">
            This file has no tests yet. Add its first step; what is written
            stays as it is.
          </p>
          <StepPalette
            :forms="builder.catalog.palette"
            :label="paletteLabel"
            @add="add"
          >
            <DisabledReason v-slot="{ describedBy }" :reason="recordReason">
              <Button
                size="sm"
                variant="ghost"
                :disabled="recordReason !== null || recordingOn"
                :aria-describedby="describedBy"
                data-builder="record"
                @click="recordOpen = true"
              >
                <CircleDotIcon aria-hidden="true" />
                Record
              </Button>
            </DisabledReason>
          </StepPalette>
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
        >
          <DisabledReason v-slot="{ describedBy }" :reason="recordReason">
            <Button
              size="sm"
              variant="ghost"
              :disabled="recordReason !== null || recordingOn"
              :aria-describedby="describedBy"
              data-builder="record"
              @click="recordOpen = true"
            >
              <CircleDotIcon aria-hidden="true" />
              Record
            </Button>
          </DisabledReason>
        </StepPalette>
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
          <DisabledReason v-slot="{ describedBy }" :reason="recordReason">
            <Button
              size="sm"
              variant="ghost"
              :disabled="recordReason !== null || recordingOn"
              :aria-describedby="describedBy"
              data-builder="record"
              @click="recordOpen = true"
            >
              <CircleDotIcon aria-hidden="true" />
              Record
            </Button>
          </DisabledReason>
        </StepPalette>
      </template>
      <RecordDialog
        v-model:open="recordOpen"
        :start-path="startPath"
        :busy="recording.state.value === 'starting'"
        :failure="
          recording.state.value === 'idle' ? recording.failure.value : null
        "
        @start="startRecording"
      />
      <CheckChoice
        :picked="picked"
        @choose="chooseCheck"
        @cancel="picked = null"
      />
    </div>
  </div>
</template>
