<script setup lang="ts">
import {
  applyCheck,
  applyRecordedStep,
  DATA_TITLE,
  finishRecording,
  recordingPlace,
} from "@shared/recorded-steps";
import { addTest, setStepField } from "@shared/test-blocks";
import type {
  IRecordedChange,
  IRecordingMessage,
  IRecordingPlace,
  IStepForm,
  IStepValue,
} from "@shared/types";
import { CircleDotIcon, PlusIcon } from "@lucide/vue";
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  watch,
} from "vue";
import DisabledReason from "@/components/DisabledReason.vue";
import NoteBanner from "@/components/NoteBanner.vue";
import { Button } from "@/components/ui/button";
import { RECORDING_HIGHLIGHT, useRecording } from "@/composables/useRecording";
import { newStepValue } from "@/composables/useTestBuilder";
import type { ITestBuilder } from "@/composables/useTestBuilder";
import { mayStartRuns } from "@/state/access";
import { consoleConfig } from "@/state/config";
import type { IPickedElement, IRecordingNote, IStepPlace } from "@/types";
import AddStepBar from "./AddStepBar.vue";
import AddStepMenu from "./AddStepMenu.vue";
import BuilderTest from "./BuilderTest.vue";
import CheckChoice from "./CheckChoice.vue";
import RecordDialog from "./RecordDialog.vue";
import RecorderScreen from "./RecorderScreen.vue";
import TestSettings from "./TestSettings.vue";

// The test file as blocks (the editor's Builder tab): the file's settings folded to one line, then
// the steps in a column that scrolls on its own, each test's steps one line each, and at its foot
// the add bar, always in view: Add a step (or `/`) opens the add menu, its chips add the steps used
// most, and a step goes after the selected one ("+ step here" between steps: at that place). The
// added step opens with what it does. ↑/↓ on a step's line move the selection, Enter opens it. A
// blank file, or a header with no tests, starts with the add bar alone: the first step makes the
// first test. A file that is not YAML shows only where it is wrong. While a recording goes, its
// screen stands beside the steps (below them on a narrow screen); `recording` tells the page.

const props = defineProps<{ builder: ITestBuilder }>();
const emit = defineEmits<{ recording: [on: boolean] }>();

const outline = computed(() => {
  const result = props.builder.outline.value;
  return result.state === "outline" ? result.outline : null;
});
const failure = computed(() => {
  const result = props.builder.outline.value;
  return result.state === "error" ? result : null;
});
const fileRaw = computed(
  () =>
    outline.value?.raw.filter((part) => !part.key.startsWith("tests.")) ?? []
);
const paletteLabel = computed(() => {
  const selection = props.builder.selection.value;
  return outline.value === null
    ? "Add the first step"
    : selection.step === null
    ? "Add a step at the end of the test"
    : "Add a step after the selected one";
});
const stepCount = computed(
  () =>
    outline.value?.tests.reduce((sum, test) => sum + test.steps.length, 0) ?? 0
);
const countWords = computed(() => {
  const tests = outline.value?.tests.length ?? 0;
  const steps = `${stepCount.value} ${
    stepCount.value === 1 ? "step" : "steps"
  }`;
  return tests > 1 ? `${tests} tests · ${steps}` : steps;
});
const showsSteps = computed(
  () =>
    outline.value !== null ||
    failure.value === null ||
    props.builder.canStart.value
);

function addNewTest(): void {
  const next = outline.value?.tests.length ?? 0;
  if (props.builder.edit((text) => addTest(text, "A new test"))) {
    props.builder.selection.value = { test: next, step: null };
  }
}

// The add menu: where its step goes (undefined: after the selection).
const menuOpen = ref(false);
const menuPlace = ref<IStepPlace | undefined>(undefined);
const list = ref<HTMLElement | null>(null);

function openMenu(place?: IStepPlace): void {
  menuPlace.value = place;
  menuOpen.value = true;
}

function add(form: IStepForm, place?: IStepPlace): void {
  if (props.builder.insertAfterSelection([newStepValue(form)], place)) {
    props.builder.selection.value = {
      ...props.builder.selection.value,
      open: true,
      help: true,
    };
  }
}

function addFromMenu(form: IStepForm): void {
  add(form, menuPlace.value);
  menuPlace.value = undefined;
}

// The selected step stays in view of the steps' own scroll.
watch(
  () => props.builder.selection.value,
  async () => {
    await nextTick();
    list.value
      ?.querySelector('[data-builder="step"][data-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }
);

// Every step in order, across the file's tests: what ↑/↓ walk.
const stepOrder = computed(
  () =>
    outline.value?.tests.flatMap((test) =>
      test.steps.map((step) => ({ test: test.index, step: step.index }))
    ) ?? []
);

const MOVES: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };

async function listKey(event: KeyboardEvent): Promise<void> {
  const line = event.target;
  if (
    !(line instanceof HTMLElement) ||
    line.dataset.builder !== "step-line" ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  ) {
    return;
  }
  const selection = props.builder.selection.value;
  if (event.key === "Escape" && selection.open === true) {
    event.preventDefault();
    props.builder.selection.value = {
      test: selection.test,
      step: selection.step,
    };
    return;
  }
  const move = MOVES[event.key];
  if (move === undefined) {
    return;
  }
  event.preventDefault();
  const order = stepOrder.value;
  const current = order.findIndex(
    (place) => place.test === selection.test && place.step === selection.step
  );
  const next = order[Math.min(Math.max(current + move, 0), order.length - 1)];
  if (next === undefined) {
    return;
  }
  props.builder.selection.value = { test: next.test, step: next.step };
  await nextTick();
  list.value
    ?.querySelector<HTMLElement>(
      `[data-builder="step"][data-test="${next.test}"][data-step="${next.step}"] [data-builder="step-line"]`
    )
    ?.focus();
}

// `/` opens the add menu, unless the key is someone's typing: in a field, in a dialog, or on the
// recording's screen (which sends keys to the site).
function typing(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest(
        'input, textarea, select, [role="dialog"], [data-builder="record-screen"]'
      ) !== null)
  );
}

function slash(event: KeyboardEvent): void {
  if (
    event.key !== "/" ||
    event.defaultPrevented ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    menuOpen.value ||
    !showsSteps.value ||
    typing(event.target) ||
    document.querySelector('[role="dialog"][data-state="open"]') !== null
  ) {
    return;
  }
  event.preventDefault();
  openMenu();
}

onMounted(() => document.addEventListener("keydown", slash));
onBeforeUnmount(() => document.removeEventListener("keydown", slash));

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
const screenShown = computed(
  () => recordingOn.value && recording.started.value !== null
);
watch(screenShown, (shown) => emit("recording", shown), { immediate: true });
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
      screenShown
        ? 'grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]'
        : ''
    "
  >
    <div
      v-if="screenShown && recording.started.value !== null"
      class="lg:order-last"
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
    <div class="order-first min-w-0 space-y-3" data-builder="root">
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

      <NoteBanner
        v-if="!showsSteps && failure !== null"
        tone="fail"
        data-builder="error"
      >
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

      <template v-else>
        <TestSettings
          v-if="outline !== null"
          :builder="builder"
          :header="outline.header"
          :raw="fileRaw"
        />

        <section
          class="flex flex-col rounded-lg border bg-card"
          aria-label="Steps"
          data-builder="steps"
        >
          <div class="flex items-center gap-2 border-b px-3 py-1.5">
            <h2
              class="text-xs font-medium tracking-wide text-muted-foreground uppercase"
            >
              Steps
            </h2>
            <span
              v-if="outline !== null"
              class="text-xs text-muted-foreground"
              data-builder="step-count"
              >{{ countWords }}</span
            >
            <div class="ml-auto flex items-center gap-1">
              <Button
                v-if="outline !== null"
                size="xs"
                variant="ghost"
                data-builder="add-test"
                @click="addNewTest"
              >
                <PlusIcon aria-hidden="true" />
                Add a test
              </Button>
              <DisabledReason v-slot="{ describedBy }" :reason="recordReason">
                <Button
                  size="xs"
                  variant="ghost"
                  :disabled="recordReason !== null || recordingOn"
                  :aria-describedby="describedBy"
                  data-builder="record"
                  @click="recordOpen = true"
                >
                  <CircleDotIcon
                    :class="recordingOn ? 'text-fail' : ''"
                    aria-hidden="true"
                  />
                  {{ recordingOn ? "Recording" : "Record" }}
                </Button>
              </DisabledReason>
            </div>
          </div>
          <div
            ref="list"
            class="max-h-[max(16rem,calc(100dvh-25rem))] min-h-24 space-y-3 overflow-y-auto overscroll-contain p-1.5"
            data-builder="step-list"
            @keydown="listKey"
          >
            <template v-if="outline !== null">
              <BuilderTest
                v-for="test in outline.tests"
                :key="test.index"
                :builder="builder"
                :test="test"
                :deletable="outline.tests.length > 1"
                @insert="openMenu"
              />
              <p
                v-if="outline.tests.length === 0"
                class="p-2 text-sm text-muted-foreground"
              >
                No tests yet: add a step to make the first one.
              </p>
            </template>
            <p
              v-else-if="failure !== null"
              class="p-2 text-sm text-muted-foreground"
            >
              This file has no tests yet. Add its first step; what is written
              stays as it is.
            </p>
            <p v-else class="p-2 text-sm text-muted-foreground">
              A new test starts with its first step: add it below, or record it
              on the site.
            </p>
          </div>
          <div
            class="sticky bottom-(--builder-bar-offset,0px) z-10 rounded-b-lg border-t bg-card p-2"
          >
            <AddStepBar
              :forms="builder.catalog.palette"
              :label="paletteLabel"
              @menu="openMenu()"
              @add="(form) => add(form)"
            />
          </div>
        </section>
      </template>
      <AddStepMenu
        v-model:open="menuOpen"
        :forms="builder.catalog.palette"
        @add="addFromMenu"
      />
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
