<script setup lang="ts">
import { ChevronRightIcon } from "@lucide/vue";
import { trackerListSchema } from "@shared/api";
import type { ITrackerInfo } from "@shared/types";
import { useTitle } from "@vueuse/core";
import { onMounted, ref } from "vue";
import PageBar from "@/components/PageBar.vue";
import StatusGlyph from "@/components/StatusGlyph.vue";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getJson, messageOf } from "@/lib/api";
import { TONE_CLASSES } from "@/lib/status";
import { TRACKER_ABOUT, trackerPath, trackerState } from "@/lib/trackers";

// The issue trackers a run's failures can be filed in: one card each, saying how far it is set up
// on this console. A card opens the tracker's own page (TrackerPage), where its format is.

useTitle("Trackers · QA Console");

const trackers = ref<ITrackerInfo[] | null>(null);
const error = ref<string | null>(null);

async function load(): Promise<void> {
  error.value = null;
  try {
    trackers.value = await getJson("/api/trackers", trackerListSchema);
  } catch (failure) {
    error.value = messageOf(failure);
  }
}

onMounted(load);
</script>

<template>
  <PageBar>Trackers</PageBar>

  <div
    v-if="error !== null"
    class="flex min-h-[38px] flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/60 px-4 py-1.5 text-sm"
    :class="TONE_CLASSES.fail.soft"
    role="alert"
  >
    <p class="min-w-0 flex-1" :class="TONE_CLASSES.fail.text">{{ error }}</p>
    <Button size="sm" variant="outline" @click="load()">Try again</Button>
  </div>

  <div v-else class="min-h-0 flex-1 overflow-y-auto">
    <div class="mx-auto w-full max-w-3xl space-y-5 px-6 py-6">
      <p class="text-sm text-muted-foreground">
        A run's failures can be filed as issues in these trackers. Open one to
        connect it or to set the format of its issues.
      </p>

      <div
        v-if="trackers === null"
        class="grid gap-3 sm:grid-cols-2"
        aria-label="Reading the trackers"
      >
        <Skeleton class="h-28 w-full" />
        <Skeleton class="h-28 w-full" />
      </div>

      <ul v-else class="grid gap-3 sm:grid-cols-2">
        <li v-for="tracker in trackers" :key="tracker.kind">
          <RouterLink
            :to="trackerPath(tracker.kind)"
            class="group flex h-full flex-col gap-3 rounded-lg px-4 py-4 ring-1 ring-border outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <span class="flex items-center justify-between gap-3">
              <span class="text-base font-semibold">{{ tracker.label }}</span>
              <ChevronRightIcon
                class="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </span>
            <span class="text-sm text-muted-foreground">{{
              TRACKER_ABOUT[tracker.kind]
            }}</span>
            <span class="mt-auto flex items-center gap-2 text-sm">
              <StatusGlyph
                :glyph="trackerState(tracker).glyph"
                :tone="trackerState(tracker).tone"
                class="size-3.5"
              />
              <span :class="TONE_CLASSES[trackerState(tracker).tone].text">{{
                trackerState(tracker).label
              }}</span>
            </span>
          </RouterLink>
        </li>
      </ul>
    </div>
  </div>
</template>
