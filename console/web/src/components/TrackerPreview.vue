<script setup lang="ts">
import { issueDraftSchema } from "@shared/api";
import { issueProposals } from "@shared/failures";
import { settleRun } from "@shared/reducer";
import type {
  IDraftRequest,
  IIssueDraft,
  IIssueProposal,
  IIssueTemplate,
  ITrackerKind,
} from "@shared/types";
import { computed, onBeforeUnmount, ref, useId, watch } from "vue";
import { useClock } from "@/composables/useClock";
import { messageOf, postJson } from "@/lib/api";
import { formatWhen } from "@/lib/format";
import { isFailedRun, isFinishedStatus } from "@/lib/status";
import { mayActOn, mayDraftIssues } from "@/state/access";
import { runs, runWithId } from "@/state/runs";
import { followedRunId, followRun, liveReady, liveRun } from "@/state/stream";
import type { IPermission } from "@/types";
import DisabledReason from "./DisabledReason.vue";
import NoteBanner from "./NoteBanner.vue";
import { Button } from "./ui/button";
import { Label } from "./ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";

// The format on a real failure: one of the last failed runs (one this person may act on: a prod
// run takes an operator), one of its failures, rendered by the server as an issue draft. Nothing
// is sent to the tracker. Someone who may change the format previews the one in the form, saved
// or not; anyone else the saved one. The run's failures come from following it in the event
// stream, as its page does.

const props = defineProps<{
  kind: ITrackerKind;
  // The format in the form; null while it is not complete (no project, no issue type).
  template: IIssueTemplate | null;
  saved: IIssueTemplate | null;
  editing: IPermission;
}>();

const RECENT_RUNS = 10;

const ids = { run: useId(), failure: useId() };
const now = useClock();
const runId = ref("");
const fingerprint = ref("");
const proposals = ref<IIssueProposal[] | null>(null);
const draft = ref<IIssueDraft | null>(null);
const busy = ref(false);
const failure = ref<string | null>(null);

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

// Another preview (the other tracker's) may follow another run since.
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
      fingerprint.value = only.fingerprint;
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
  // The same run again follows it again if another preview took the stream since.
  if (typeof value !== "string" || (value === runId.value && following.value)) {
    return;
  }
  runId.value = value;
  fingerprint.value = "";
  proposals.value = null;
  draft.value = null;
  failure.value = null;
  followRun(value);
}

function pickFailure(value: unknown): void {
  if (typeof value === "string") {
    fingerprint.value = value;
    draft.value = null;
    failure.value = null;
  }
}

// Why Preview is greyed out: the role, or a format it cannot render yet.
const reason = computed<string | null>(() => {
  if (props.editing.allowed) {
    return props.template === null
      ? "Pick the project and the issue type first."
      : null;
  }
  const drafting = mayDraftIssues();
  if (!drafting.allowed) {
    return drafting.reason;
  }
  return props.saved === null ? "No format is saved yet." : null;
});

const ready = computed(
  () =>
    reason.value === null &&
    following.value &&
    fingerprint.value !== "" &&
    !busy.value
);

async function preview(): Promise<void> {
  if (!ready.value) {
    return;
  }
  const request: IDraftRequest = {
    runId: runId.value,
    fingerprint: fingerprint.value,
  };
  if (props.editing.allowed && props.template !== null) {
    request.template = props.template;
  }
  busy.value = true;
  failure.value = null;
  try {
    draft.value = await postJson(
      `/api/trackers/${encodeURIComponent(props.kind)}/draft`,
      request,
      issueDraftSchema
    );
  } catch (error) {
    draft.value = null;
    failure.value = messageOf(error);
  } finally {
    busy.value = false;
  }
}

// What a field's value reads as: an option by its name, a list of them joined.
function shownValue(field: IIssueDraft["fields"][number]): string {
  const nameOf = (id: string): string =>
    field.options.find((option) => option.id === id)?.name ?? id;
  if (field.type === "option") {
    return field.value.trim() === "" ? "" : nameOf(field.value.trim());
  }
  if (field.type === "options") {
    return field.value
      .split(",")
      .map((id) => id.trim())
      .filter((id) => id !== "")
      .map(nameOf)
      .join(", ");
  }
  return field.value;
}
</script>

<template>
  <section :aria-labelledby="`${ids.run}-heading`" class="grid gap-4">
    <div class="grid gap-1">
      <h3 :id="`${ids.run}-heading`" class="text-sm font-semibold">Preview</h3>
      <p class="text-xs text-muted-foreground">
        The format on a failure of a recent run, as the issue would be drafted.
        Nothing is sent to the tracker.
      </p>
    </div>

    <p v-if="candidates.length === 0" class="text-sm text-muted-foreground">
      {{ noneAllowed ?? "No recent failed run to preview on." }}
    </p>
    <div v-else class="grid gap-4">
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
            <SelectValue
              :placeholder="
                runId === ''
                  ? 'Pick a run first'
                  : proposals === null || !following
                  ? 'Reading its failures…'
                  : proposals.length === 0
                  ? 'No failure to file in it'
                  : 'A failure'
              "
              class="min-w-0"
            />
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
    </div>

    <div v-if="candidates.length > 0" class="flex flex-wrap items-center gap-3">
      <DisabledReason v-slot="{ describedBy }" :reason="reason">
        <Button
          size="sm"
          variant="outline"
          :disabled="!ready"
          :aria-describedby="describedBy"
          @click="preview()"
        >
          {{ busy ? "Rendering…" : "Preview" }}
        </Button>
      </DisabledReason>
      <p
        v-if="!editing.allowed && reason === null"
        class="text-xs text-muted-foreground"
      >
        Renders the saved format.
      </p>
    </div>

    <NoteBanner v-if="failure !== null" tone="fail" alert>{{
      failure
    }}</NoteBanner>

    <div v-if="draft !== null" class="grid gap-3" aria-live="polite">
      <NoteBanner v-if="draft.missing.length > 0" tone="flaky">
        Empty on this failure, but required: {{ draft.missing.join(", ") }}.
      </NoteBanner>
      <dl class="grid gap-3 rounded-md px-3 py-3 ring-1 ring-border">
        <div v-for="field in draft.fields" :key="field.id" class="grid gap-0.5">
          <dt class="flex items-baseline gap-2 text-xs font-medium">
            {{ field.name }}
            <span v-if="field.required" class="font-normal text-faint"
              >required</span
            >
          </dt>
          <dd
            class="text-sm break-words whitespace-pre-wrap"
            :class="field.type === 'rich-text' ? 'font-mono text-xs' : ''"
          >
            <template v-if="shownValue(field).trim() !== ''">{{
              shownValue(field)
            }}</template>
            <span v-else class="text-faint">empty</span>
          </dd>
        </div>
        <div class="grid gap-0.5">
          <dt class="text-xs font-medium">Its label</dt>
          <dd class="font-mono text-xs">{{ draft.label }}</dd>
        </div>
        <div class="grid gap-0.5">
          <dt class="text-xs font-medium">Screenshot</dt>
          <dd class="text-sm">
            {{
              draft.screenshot === null
                ? "None to attach for this failure."
                : draft.attachScreenshot
                ? "Attached."
                : "Not attached (the format leaves it out)."
            }}
          </dd>
        </div>
      </dl>
      <p v-if="draft.duplicate !== null" class="text-sm text-muted-foreground">
        The tracker has an open issue for this failure already:
        <a
          :href="draft.duplicate.url"
          target="_blank"
          rel="noreferrer"
          class="rounded-sm text-run underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
          >{{ draft.duplicate.key }}</a
        >
        ({{ draft.duplicate.summary }}). Filing it would add a comment there.
      </p>
    </div>
  </section>
</template>
