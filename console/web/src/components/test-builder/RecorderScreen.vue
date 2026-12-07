<script setup lang="ts">
import { RECORDER_KEYS } from "@shared/api";
import type { IRecorderInput, IRecordingStarted } from "@shared/types";
import {
  CircleStopIcon,
  MonitorSmartphoneIcon,
  ScanSearchIcon,
  SparklesIcon,
  TriangleAlertIcon,
} from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Toggle } from "@/components/ui/toggle";

// The recording's live screen (frames from the console's browser) and the person's input on it:
// a click (or, in Check mode, a pick that clicks nothing), keys and typing while it has the focus,
// the wheel, and a typed address on the environment's own site. Buttons add the checks that need
// no element: no errors on the page, fits the screen width, an AI look.

const props = defineProps<{
  started: IRecordingStarted;
  frame: string | null;
  page: { path: string; title: string } | null;
  notices: string[];
}>();
const checkMode = defineModel<boolean>("checkMode", { required: true });
const emit = defineEmits<{
  input: [event: IRecorderInput];
  stop: [];
  noErrors: [];
  fitsWidth: [];
  aiLook: [words: string];
}>();

const SITE_PATH = /^\/(?![/\\])[^\s\p{Cc}]{0,499}$/u;
const MAX_WHEEL = 5000;
const KEYS: ReadonlySet<string> = new Set(RECORDER_KEYS);

const screen = ref<HTMLImageElement | null>(null);
const address = ref("/");
const asking = ref(false);
const words = ref("");

watch(
  () => props.page?.path,
  (path) => {
    if (path !== undefined) {
      address.value = path;
    }
  },
  { immediate: true }
);

const origin = computed(() => {
  try {
    return new URL(props.started.baseUrl).origin;
  } catch {
    return props.started.baseUrl;
  }
});
const addressProblem = computed(() =>
  SITE_PATH.test(address.value) ? null : "A path on the site, from /"
);

function isRecorderKey(key: string): key is (typeof RECORDER_KEYS)[number] {
  return KEYS.has(key);
}

function fractionOf(event: MouseEvent): { x: number; y: number } | null {
  const image = screen.value;
  if (image === null) {
    return null;
  }
  const box = image.getBoundingClientRect();
  if (box.width === 0 || box.height === 0) {
    return null;
  }
  const clamp = (value: number): number => Math.min(1, Math.max(0, value));
  return {
    x: clamp((event.clientX - box.left) / box.width),
    y: clamp((event.clientY - box.top) / box.height),
  };
}

function pointerUp(event: PointerEvent): void {
  const point = fractionOf(event);
  if (point === null || event.button !== 0) {
    return;
  }
  emit("input", { type: checkMode.value ? "pick" : "click", ...point });
}

function wheel(event: WheelEvent): void {
  const point = fractionOf(event);
  if (point === null) {
    return;
  }
  event.preventDefault();
  const clamp = (value: number): number =>
    Math.min(MAX_WHEEL, Math.max(-MAX_WHEEL, Math.round(value)));
  emit("input", {
    type: "wheel",
    ...point,
    dx: clamp(event.deltaX),
    dy: clamp(event.deltaY),
  });
}

function keydown(event: KeyboardEvent): void {
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return;
  }
  if (isRecorderKey(event.key)) {
    event.preventDefault();
    emit("input", { type: "key", key: event.key });
    return;
  }
  if (event.key.length === 1) {
    event.preventDefault();
    emit("input", { type: "text", text: event.key });
  }
}

function paste(event: ClipboardEvent): void {
  const text = event.clipboardData?.getData("text/plain") ?? "";
  event.preventDefault();
  if (text !== "") {
    emit("input", { type: "text", text: text.slice(0, 1000) });
  }
}

function go(): void {
  if (addressProblem.value === null) {
    emit("input", { type: "goto", path: address.value });
  }
}

function askAi(): void {
  const said = words.value.trim();
  if (said !== "") {
    emit("aiLook", said);
    words.value = "";
    asking.value = false;
  }
}
</script>

<template>
  <section
    class="space-y-2 rounded-lg border p-3"
    aria-label="The recording"
    data-builder="recorder"
  >
    <form class="flex items-center gap-1" @submit.prevent="go">
      <span class="truncate text-xs text-muted-foreground">{{ origin }}</span>
      <Input
        v-model="address"
        class="h-8 font-mono text-xs"
        aria-label="The page's path on the site"
        data-field="record-address"
      />
      <Button size="sm" variant="outline" type="submit">Go</Button>
    </form>
    <p v-if="addressProblem !== null" class="text-xs text-fail">
      {{ addressProblem }}
    </p>

    <div
      class="relative mx-auto overflow-hidden rounded-md border bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring"
      :style="{ maxWidth: `${started.viewport.width}px` }"
      tabindex="0"
      role="application"
      aria-label="The site, live: click, type and scroll here"
      data-builder="record-screen"
      @keydown="keydown"
      @paste="paste"
    >
      <img
        v-if="frame !== null"
        ref="screen"
        :src="frame"
        :width="started.viewport.width"
        :height="started.viewport.height"
        class="block h-auto w-full select-none"
        :class="checkMode ? 'cursor-crosshair' : 'cursor-pointer'"
        draggable="false"
        alt=""
        @pointerup="pointerUp"
        @wheel="wheel"
      />
      <div
        v-else
        class="flex items-center justify-center text-sm text-muted-foreground"
        :style="{
          aspectRatio: `${started.viewport.width} / ${started.viewport.height}`,
        }"
      >
        Opening the site…
      </div>
    </div>
    <p class="flex items-center gap-1 text-xs text-muted-foreground">
      <MonitorSmartphoneIcon class="size-3.5" aria-hidden="true" />
      {{ started.env }} · {{ started.viewport.width }}×{{
        started.viewport.height
      }}{{ started.touch ? " · taps" : "" }}
      <span v-if="page !== null" class="truncate">· {{ page.title }}</span>
    </p>

    <ul v-if="notices.length > 0" class="space-y-0.5">
      <li
        v-for="(notice, index) in notices"
        :key="index"
        class="flex items-start gap-1 text-xs text-flaky"
      >
        <TriangleAlertIcon
          class="mt-0.5 size-3.5 shrink-0"
          aria-hidden="true"
        />
        {{ notice }}
      </li>
    </ul>

    <div class="flex flex-wrap items-center gap-1.5">
      <Toggle
        v-model="checkMode"
        size="sm"
        variant="outline"
        aria-label="Check mode: a click asks what to check"
        data-builder="check-mode"
      >
        <ScanSearchIcon aria-hidden="true" />
        Check mode
      </Toggle>
      <Button
        size="sm"
        variant="outline"
        title="Check the page has no errors"
        data-builder="record-no-errors"
        @click="emit('noErrors')"
        >No errors</Button
      >
      <Button
        size="sm"
        variant="outline"
        title="Check nothing scrolls sideways"
        data-builder="record-fits-width"
        @click="emit('fitsWidth')"
        >Fits the width</Button
      >
      <Button
        size="sm"
        variant="outline"
        :aria-expanded="asking"
        title="AI agent: explore the page and report problems"
        data-builder="record-ai"
        @click="asking = !asking"
      >
        <SparklesIcon aria-hidden="true" />
        AI agent: look for problems
      </Button>
      <Button
        size="sm"
        variant="outline"
        class="ml-auto"
        data-builder="record-stop"
        @click="emit('stop')"
      >
        <CircleStopIcon aria-hidden="true" />
        Stop
      </Button>
    </div>
    <form v-if="asking" class="flex gap-2" @submit.prevent="askAi">
      <Input
        v-model="words"
        placeholder="What to look at, in your words"
        aria-label="What the AI should look at"
        data-field="record-ai-words"
      />
      <Button size="sm" type="submit" :disabled="words.trim() === ''"
        >Add</Button
      >
    </form>
  </section>
</template>
