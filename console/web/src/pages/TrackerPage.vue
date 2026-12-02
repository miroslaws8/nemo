<script setup lang="ts">
import { TRACKER_LABELS, trackerListSchema } from "@shared/api";
import type { ITrackerInfo, ITrackerKind } from "@shared/types";
import { useTitle } from "@vueuse/core";
import { computed, onMounted, ref, watch } from "vue";
import PageBar from "@/components/PageBar.vue";
import PermissionNote from "@/components/PermissionNote.vue";
import PlaceholderHelp from "@/components/PlaceholderHelp.vue";
import PreviewFailurePicker from "@/components/PreviewFailurePicker.vue";
import StatusGlyph from "@/components/StatusGlyph.vue";
import TrackerTemplateForm from "@/components/TrackerTemplateForm.vue";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getJson, messageOf } from "@/lib/api";
import { TONE_CLASSES } from "@/lib/status";
import { TRACKER_ABOUT, TRACKER_SETTINGS, trackerState } from "@/lib/trackers";
import { mayEditTrackers } from "@/state/access";
import type { IPreviewFailure } from "@/types";

// One issue tracker: the settings it takes when this console has none, else the format of its
// issues (a form) with a preview on a real failure and the placeholders beside it. Anyone signed
// in sees it; changing it takes an operator.

const props = defineProps<{ kind: ITrackerKind }>();

const label = computed(() => TRACKER_LABELS[props.kind]);
useTitle(computed(() => `${label.value} · Trackers · QA Console`));

const tracker = ref<ITrackerInfo | null>(null);
// The failure the Preview renders on: the page follows one run at a time.
const previewFailure = ref<IPreviewFailure | null>(null);
const error = ref<string | null>(null);
const editing = computed(() => mayEditTrackers());

async function load(): Promise<void> {
  error.value = null;
  tracker.value = null;
  try {
    const trackers = await getJson("/api/trackers", trackerListSchema);
    const found = trackers.find((candidate) => candidate.kind === props.kind);
    if (found === undefined) {
      error.value = `${label.value} is not offered by this console.`;
      return;
    }
    tracker.value = found;
  } catch (failure) {
    error.value = messageOf(failure);
  }
}

onMounted(load);
watch(() => props.kind, load);
</script>

<template>
  <PageBar :crumbs="[{ label: 'Trackers', to: '/trackers' }]">
    {{ label }}
  </PageBar>

  <div
    v-if="error !== null"
    class="flex min-h-[38px] flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/60 px-4 py-1.5 text-sm"
    :class="TONE_CLASSES.fail.soft"
    role="alert"
  >
    <p class="min-w-0 flex-1" :class="TONE_CLASSES.fail.text">{{ error }}</p>
    <Button size="sm" variant="outline" @click="load()">Try again</Button>
  </div>

  <div
    v-else-if="tracker === null"
    class="mx-auto grid w-full max-w-3xl gap-3 px-6 py-6"
    :aria-label="`Reading ${label}`"
  >
    <Skeleton class="h-5 w-48" />
    <Skeleton class="h-8 w-full" />
    <Skeleton class="h-40 w-full" />
  </div>

  <!-- From `lg` the format and the placeholders each scroll in their own column; below, one page. -->
  <div v-else class="lg:flex lg:min-h-0 lg:flex-1">
    <div class="min-w-0 lg:flex-1 lg:overflow-y-auto">
      <div class="mx-auto w-full max-w-3xl space-y-6 px-6 py-6">
        <div class="grid gap-2">
          <p class="text-sm text-muted-foreground">
            {{ TRACKER_ABOUT[tracker.kind] }}
          </p>
          <p class="flex items-center gap-2 text-sm">
            <StatusGlyph
              :glyph="trackerState(tracker).glyph"
              :tone="trackerState(tracker).tone"
              class="size-3.5"
            />
            <span :class="TONE_CLASSES[trackerState(tracker).tone].text">{{
              trackerState(tracker).label
            }}</span>
          </p>
        </div>

        <template v-if="tracker.configured">
          <PermissionNote :permission="editing" />
          <section aria-labelledby="tracker-format" class="grid gap-4">
            <h2
              id="tracker-format"
              class="border-b pb-2 text-base font-semibold"
            >
              Format of its issues
            </h2>
            <TrackerTemplateForm
              :tracker="tracker"
              :editing="editing"
              :preview-failure="previewFailure"
            >
              <PreviewFailurePicker v-model="previewFailure" />
            </TrackerTemplateForm>
          </section>
        </template>

        <div v-else class="grid gap-2 text-sm text-muted-foreground">
          <p>
            It takes these settings (in the console's environment or its
            <code class="font-mono text-xs">.env</code>), then a restart of the
            console:
          </p>
          <ul class="flex flex-wrap gap-x-4 gap-y-1">
            <li
              v-for="setting in TRACKER_SETTINGS[tracker.kind]"
              :key="setting"
            >
              <code class="font-mono text-xs text-foreground">{{
                setting
              }}</code>
            </li>
          </ul>
        </div>
      </div>
    </div>

    <aside
      v-if="tracker.configured"
      class="min-w-0 px-6 py-6 max-lg:border-t lg:w-[22rem] lg:shrink-0 lg:overflow-y-auto lg:border-l lg:px-5 xl:w-[26rem]"
    >
      <PlaceholderHelp />
    </aside>
  </div>
</template>
