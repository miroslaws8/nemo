<script setup lang="ts">
import { ChevronRightIcon } from "@lucide/vue";
import type { IAiCheckNote, IStepAiCheck } from "@shared/types";
import { computed, ref } from "vue";
import { hideBroken } from "@/lib/images";
import { isServedRunFile, runFileUrl } from "@/lib/paths";
import { AI_CHECK_LOOKS } from "@/lib/status";
import HelpLink from "./HelpLink.vue";
import ScreenshotPreview from "./ScreenshotPreview.vue";
import StatusGlyph from "./StatusGlyph.vue";

// What an ai_check decided, under its step's row: the verdict, how sure, and why. It opens on each
// look the judge took (model, verdict, where it looked) and the screenshot it saw, circled where
// it found something wrong. What its page offers for the verdict (filing it as an issue) is its
// slot, beside the verdict.

const props = defineProps<{
  runId: string;
  check: IStepAiCheck;
  // The screenshot may be opened (prod's take an operator).
  filesAllowed: boolean;
}>();

const open = ref(false);

// What the row says when the judge gave no reason.
const NO_REASON: Record<IAiCheckNote["outcome"], string | null> = {
  pass: null,
  fail: null,
  unsure: null,
  not_judged: "No model answered.",
  off: "AI is off in this run: judge the screenshot yourself.",
};

const look = computed(() => AI_CHECK_LOOKS[props.check.note.outcome]);

const reason = computed(() => {
  const note = props.check.note;
  return (
    note.reason ??
    note.attempts.find((attempt) => attempt.error !== null)?.error ??
    NO_REASON[note.outcome]
  );
});

const shotUrl = computed(() => {
  const shot = props.check.markedShot ?? props.check.shot;
  return props.filesAllowed && shot !== null && isServedRunFile(shot)
    ? runFileUrl(props.runId, shot)
    : null;
});

const hasDetails = computed(
  () => props.check.note.attempts.length > 0 || shotUrl.value !== null
);

function percent(confidence: number | null): string {
  return confidence === null ? "" : `${Math.round(confidence * 100)}%`;
}

function firstLine(text: string): string {
  return text.split("\n", 1)[0] ?? text;
}
</script>

<template>
  <div class="mt-0.5 text-xs">
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <button
        type="button"
        class="-mx-1 inline-flex items-center gap-1.5 rounded-sm px-1 py-0.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 disabled:hover:bg-transparent"
        :disabled="!hasDetails"
        :aria-expanded="hasDetails ? open : undefined"
        @click="open = !open"
      >
        <StatusGlyph :glyph="look.glyph" :tone="look.tone" class="size-3" />
        <span class="font-medium text-foreground">{{ look.label }}</span>
        <span
          v-if="check.note.confidence !== null"
          class="tabular-nums text-muted-foreground"
          >{{ percent(check.note.confidence) }}</span
        >
        <ChevronRightIcon
          v-if="hasDetails"
          class="size-3 text-muted-foreground transition-transform"
          :class="open ? 'rotate-90' : ''"
          aria-hidden="true"
        />
      </button>
      <HelpLink
        anchor="ai-answers-on-steps"
        topic="AI answers on steps"
        class="align-middle"
      />
      <slot />
    </div>
    <p v-if="reason !== null" class="break-words text-muted-foreground">
      {{ reason }}
    </p>
    <div v-if="open" class="mt-1.5 mb-2 space-y-2">
      <ol
        v-if="check.note.attempts.length > 0"
        class="space-y-0.5"
        aria-label="The judge's looks"
      >
        <li
          v-for="(attempt, index) in check.note.attempts"
          :key="index"
          class="flex flex-wrap gap-x-1.5 text-muted-foreground"
        >
          <span class="tabular-nums">Look {{ index + 1 }}</span>
          <span class="font-mono text-foreground">{{ attempt.model }}</span>
          <span v-if="attempt.verdict !== null"
            >{{ attempt.verdict }}
            <span class="tabular-nums">{{
              percent(attempt.confidence)
            }}</span></span
          >
          <span v-if="attempt.lookedAt !== null"
            >at “{{ attempt.lookedAt }}”</span
          >
          <span v-if="attempt.error !== null" class="text-fail">{{
            firstLine(attempt.error)
          }}</span>
        </li>
      </ol>
      <ScreenshotPreview
        v-if="shotUrl !== null"
        :shots="[{ url: shotUrl, title: check.note.question }]"
        class="block w-fit rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <img
          :src="shotUrl"
          :alt="`What the AI saw: ${check.note.question}`"
          class="max-h-80 max-w-full rounded-md border border-border"
          @error="hideBroken"
        />
      </ScreenshotPreview>
    </div>
  </div>
</template>
