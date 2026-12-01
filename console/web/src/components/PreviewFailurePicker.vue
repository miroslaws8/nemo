<script setup lang="ts">
import { issueProposals } from "@shared/failures";
import { settleRun } from "@shared/reducer";
import type { IIssueProposal } from "@shared/types";
import { computed, onBeforeUnmount, ref, useId, watch } from "vue";
import { useClock } from "@/composables/useClock";
import { formatWhen } from "@/lib/format";
import { isFailedRun, isFinishedStatus } from "@/lib/status";
import { mayActOn } from "@/state/access";
import { runs, runWithId } from "@/state/runs";
import { followedRunId, followRun, liveReady, liveRun } from "@/state/stream";
import type { IPreviewFailure } from "@/types";
import { Label } from "./ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";

// The failure every tracker's Preview renders its format on: one of the last failed runs (one this
// person may act on: a prod run takes an operator) and one of its failures. One picker for the
// page, as the tab follows one run at a time: its failures come from following it in the event
// stream, as its page does. The page lets go of the stream when it closes, if it still holds it.

const failure = defineModel<IPreviewFailure | null>({ required: true });

const RECENT_RUNS = 10;

const ids = { heading: useId(), run: useId(), failure: useId() };
const now = useClock();
const runId = ref("");
const fingerprint = ref("");
const proposals = ref<IIssueProposal[] | null>(null);

const failedRuns = computed(() =>
  runs.value.filter(
    (run) =>
      run.author === null && isFinishedStatus(run.status) && isFailedRun(run)
  )
);
const candidates = computed(() =>
  failedRuns.value
    .filter((run) => mayActOn(run.env).allowed)
    .slice(0, RECENT_RUNS)
);
// Failed runs there are, none this person may draft from: why (the role their environment takes).
const noneAllowed = computed(() => {
  const first = failedRuns.value[0];
  return candidates.value.length === 0 && first !== undefined
    ? mayActOn(first.env).reason
    : null;
});

const following = computed(
  () => runId.value !== "" && followedRunId.value === runId.value
);

watch(
  [liveReady, followedRunId],
  ([ready, followed]) => {
    if (!ready || runId.value === "" || followed !== runId.value) {
      return;
    }
    const run = runWithId(runId.value);
    if (run === undefined) {
      return;
    }
    // As the server reads a run that is over: what was still going counts as stopped.
    settleRun(liveRun);
    const found = issueProposals(run, liveRun);
    proposals.value = found;
    const only = found[0];
    if (found.length === 1 && only !== undefined) {
      pickFailure(only.fingerprint);
    }
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  if (following.value) {
    followRun(null);
  }
});

function pickRun(value: unknown): void {
  if (typeof value !== "string" || value === runId.value) {
    return;
  }
  runId.value = value;
  fingerprint.value = "";
  proposals.value = null;
  failure.value = null;
  followRun(value);
}

function pickFailure(value: unknown): void {
  if (typeof value === "string" && value !== "") {
    fingerprint.value = value;
    failure.value = { runId: runId.value, fingerprint: value };
  }
}

const failurePlaceholder = computed(() => {
  if (runId.value === "") {
    return "Pick a run first";
  }
  if (proposals.value === null) {
    return "Reading its failures…";
  }
  return proposals.value.length === 0
    ? "No failure to file in it"
    : "A failure";
});
</script>

<template>
  <section :aria-labelledby="ids.heading" class="grid gap-4">
    <div class="grid gap-1">
      <h2 :id="ids.heading" class="text-sm font-semibold">Preview on</h2>
      <p class="text-xs text-muted-foreground">
        A failure of a recent run: each tracker's Preview renders its format on
        it, as the issue would be drafted. Nothing is sent to a tracker.
      </p>
    </div>

    <p v-if="candidates.length === 0" class="text-sm text-muted-foreground">
      {{ noneAllowed ?? "No recent failed run to preview on." }}
    </p>
    <template v-else>
      <div class="grid min-w-0 gap-1.5">
        <Label :for="ids.run">Run</Label>
        <Select :model-value="runId" @update:model-value="pickRun">
          <SelectTrigger :id="ids.run" class="w-full overflow-hidden">
            <SelectValue placeholder="A failed run" class="min-w-0" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="run in candidates" :key="run.id" :value="run.id">
              {{ run.id }} · {{ run.env }} ·
              {{ formatWhen(run.createdAt, now) }}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div class="grid min-w-0 gap-1.5">
        <Label :for="ids.failure">Failure</Label>
        <Select
          :model-value="fingerprint"
          :disabled="!following || proposals === null || proposals.length === 0"
          @update:model-value="pickFailure"
        >
          <SelectTrigger :id="ids.failure" class="w-full overflow-hidden">
            <SelectValue :placeholder="failurePlaceholder" class="min-w-0" />
          </SelectTrigger>
          <SelectContent class="max-w-[min(48rem,calc(100vw-2rem))]">
            <SelectItem
              v-for="proposal in proposals ?? []"
              :key="proposal.fingerprint"
              :value="proposal.fingerprint"
            >
              {{ proposal.title }} · {{ proposal.problem }}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
    </template>
  </section>
</template>
