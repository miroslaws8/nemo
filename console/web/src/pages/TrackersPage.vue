<script setup lang="ts">
import { trackerListSchema } from "@shared/api";
import type { ITrackerInfo, ITrackerKind } from "@shared/types";
import { useTitle } from "@vueuse/core";
import { computed, onMounted, ref } from "vue";
import PageBar from "@/components/PageBar.vue";
import PermissionNote from "@/components/PermissionNote.vue";
import PlaceholderHelp from "@/components/PlaceholderHelp.vue";
import PreviewFailurePicker from "@/components/PreviewFailurePicker.vue";
import TrackerTemplateForm from "@/components/TrackerTemplateForm.vue";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getJson, messageOf } from "@/lib/api";
import { TONE_CLASSES } from "@/lib/status";
import { mayEditTrackers } from "@/state/access";
import type { IPreviewFailure } from "@/types";

// The issue trackers a run's failures can be filed in, and the format of their issues: one
// section per tracker. One this console has no settings for says which settings it takes; the
// format of one it has is a form. Anyone signed in sees it; changing it takes an operator.

useTitle("Trackers · QA Console");

// The console settings each tracker takes (console/server/config.ts).
const SETTINGS: Record<ITrackerKind, string[]> = {
  jira: [
    "QA_CONSOLE_JIRA_URL",
    "QA_CONSOLE_JIRA_EMAIL",
    "QA_CONSOLE_JIRA_TOKEN",
  ],
  clickup: ["QA_CONSOLE_CLICKUP_TOKEN"],
};

const trackers = ref<ITrackerInfo[] | null>(null);
// The one failure every tracker's Preview renders on: the tab follows one run at a time.
const previewFailure = ref<IPreviewFailure | null>(null);
const error = ref<string | null>(null);
const editing = computed(() => mayEditTrackers());
const anyConfigured = computed(
  () => trackers.value?.some((tracker) => tracker.configured) ?? false
);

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

  <!-- From `lg` the formats and the placeholders each scroll in their own column; below, one page. -->
  <div v-else class="lg:flex lg:min-h-0 lg:flex-1">
    <div class="min-w-0 lg:flex-1 lg:overflow-y-auto">
      <div class="mx-auto w-full max-w-3xl space-y-8 px-6 py-6">
        <p class="text-sm text-muted-foreground">
          A run's failures can be filed as issues in these trackers. The format
          says where an issue goes and what each of its fields holds.
        </p>
        <PermissionNote v-if="anyConfigured" :permission="editing" />
        <PreviewFailurePicker
          v-if="anyConfigured"
          v-model="previewFailure"
          class="rounded-md px-4 py-4 ring-1 ring-border"
        />

        <div
          v-if="trackers === null"
          class="grid gap-3"
          aria-label="Reading the trackers"
        >
          <Skeleton class="h-5 w-24" />
          <Skeleton class="h-8 w-full" />
          <Skeleton class="h-40 w-full" />
        </div>

        <section
          v-for="tracker in trackers ?? []"
          :key="tracker.kind"
          :aria-labelledby="`tracker-${tracker.kind}`"
          class="grid gap-4"
        >
          <h2
            :id="`tracker-${tracker.kind}`"
            class="border-b pb-2 text-base font-semibold"
          >
            {{ tracker.label }}
          </h2>
          <TrackerTemplateForm
            v-if="tracker.configured"
            :tracker="tracker"
            :editing="editing"
            :preview-failure="previewFailure"
          />
          <div v-else class="grid gap-2 text-sm text-muted-foreground">
            <p>
              Not set up on this console. It takes these settings (in the
              console's environment or its
              <code class="font-mono text-xs">.env</code>):
            </p>
            <ul class="flex flex-wrap gap-x-4 gap-y-1">
              <li v-for="setting in SETTINGS[tracker.kind]" :key="setting">
                <code class="font-mono text-xs text-foreground">{{
                  setting
                }}</code>
              </li>
            </ul>
          </div>
        </section>
      </div>
    </div>

    <aside
      v-if="anyConfigured"
      class="min-w-0 px-6 py-6 max-lg:border-t lg:w-[22rem] lg:shrink-0 lg:overflow-y-auto lg:border-l lg:px-5 xl:w-[26rem]"
    >
      <PlaceholderHelp />
    </aside>
  </div>
</template>
