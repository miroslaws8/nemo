<script setup lang="ts">
import { ChevronRightIcon } from "@lucide/vue";
import type { IExploreNote, IStepExplore } from "@shared/types";
import { computed, ref } from "vue";
import { hideBroken } from "@/lib/images";
import { isServedRunFile, runFileUrl } from "@/lib/paths";
import { EXPLORE_FINDING_LOOKS } from "@/lib/status";
import HelpLink from "./HelpLink.vue";
import StatusGlyph from "./StatusGlyph.vue";

// What an explore step found, under its step's row: one line per finding (critical, warning, or
// left for AI review), each opening on its details, what the second look said, and the
// screenshot the explorer marked. Above them, what it covered and why it stopped; "off" and "not
// explored" are one quiet line.

const props = defineProps<{
  runId: string;
  explore: IStepExplore;
  // The screenshots may be opened (prod's take an operator).
  filesAllowed: boolean;
}>();

type IFinding = IExploreNote["findings"][number];

const openFinding = ref<string | null>(null);

const summary = computed(() => {
  const note = props.explore.note;
  const parts: Record<IExploreNote["outcome"], () => string> = {
    explored: () =>
      [
        note.covered === null ? "Explored" : `Explored: ${note.covered}`,
        `${note.actions} action${note.actions === 1 ? "" : "s"}`,
        ...(note.accepted > 0 ? [`${note.accepted} accepted`] : []),
        ...(note.stoppedBecause === null
          ? []
          : [`stopped: ${note.stoppedBecause}`]),
      ].join(" · "),
    off: () => `Exploring off: ${note.reason ?? ""}`,
    not_explored: () => `Not explored: ${note.reason ?? ""}`,
  };
  return parts[note.outcome]();
});

function shotUrl(finding: IFinding): string | null {
  const shot = props.explore.shots.get(finding.attachment) ?? null;
  return props.filesAllowed && shot !== null && isServedRunFile(shot)
    ? runFileUrl(props.runId, shot)
    : null;
}

function toggle(attachment: string): void {
  openFinding.value = openFinding.value === attachment ? null : attachment;
}

function percent(confidence: number): string {
  return `${Math.round(confidence * 100)}%`;
}
</script>

<template>
  <div class="mt-0.5 text-xs">
    <p class="flex flex-wrap items-center gap-x-2 text-muted-foreground">
      <span class="break-words">{{ summary }}</span>
      <HelpLink
        anchor="findings-of-an-explore-step"
        topic="Findings of an explore step"
        class="align-middle"
      />
    </p>
    <ul
      v-if="explore.note.findings.length > 0"
      class="mt-1 space-y-0.5"
      aria-label="What the explorer found"
    >
      <li v-for="finding in explore.note.findings" :key="finding.attachment">
        <button
          type="button"
          class="-mx-1 inline-flex max-w-full items-center gap-1.5 rounded-sm px-1 py-0.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
          :aria-expanded="openFinding === finding.attachment"
          @click="toggle(finding.attachment)"
        >
          <StatusGlyph
            :glyph="EXPLORE_FINDING_LOOKS[finding.outcome].glyph"
            :tone="EXPLORE_FINDING_LOOKS[finding.outcome].tone"
            class="size-3 shrink-0"
          />
          <span class="shrink-0 font-medium text-foreground">{{
            EXPLORE_FINDING_LOOKS[finding.outcome].label
          }}</span>
          <span class="shrink-0 text-muted-foreground">{{
            finding.category
          }}</span>
          <span class="truncate text-foreground">{{ finding.title }}</span>
          <ChevronRightIcon
            class="size-3 shrink-0 text-muted-foreground transition-transform"
            :class="openFinding === finding.attachment ? 'rotate-90' : ''"
            aria-hidden="true"
          />
        </button>
        <div
          v-if="openFinding === finding.attachment"
          class="mt-1 mb-2 space-y-1.5 pl-5"
        >
          <p class="break-words text-muted-foreground">
            {{ finding.details }}
          </p>
          <p class="text-muted-foreground">
            <a
              :href="finding.url"
              target="_blank"
              rel="noopener"
              class="break-all underline underline-offset-2"
              >{{ finding.url }}</a
            >
            · sure {{ percent(finding.confidence) }}
            <template v-if="finding.secondLook !== null">
              · second look: {{ finding.secondLook }}</template
            >
          </p>
          <a
            v-if="shotUrl(finding) !== null"
            :href="shotUrl(finding) ?? undefined"
            target="_blank"
            rel="noopener"
            class="block w-fit rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <img
              :src="shotUrl(finding) ?? undefined"
              :alt="`Where the explorer saw it: ${finding.title}`"
              class="max-h-80 max-w-full rounded-md border border-border"
              @error="hideBroken"
            />
          </a>
        </div>
      </li>
    </ul>
  </div>
</template>
