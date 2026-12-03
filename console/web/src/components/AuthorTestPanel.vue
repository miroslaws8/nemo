<script setup lang="ts">
import { authorAnswerSchema, runRecordSchema } from "@shared/api";
import type { IAuthorAnswer } from "@shared/types";
import { CheckIcon, ExternalLinkIcon, LoaderIcon, XIcon } from "@lucide/vue";
import { computed, onBeforeUnmount, ref, useId, watch } from "vue";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { getJson, messageOf, postJson } from "@/lib/api";
import { runPath } from "@/lib/paths";
import { isFinishedStatus } from "@/lib/status";
import { mayActOn, refusalOf } from "@/state/access";
import { consoleConfig } from "@/state/config";
import { runWithId, upsertRun } from "@/state/runs";
import { followedRunId, followRun, liveRun } from "@/state/stream";

// Write with AI on the test editor (docs/console-help.md → Tests): a description and an
// environment start an author run (POST /api/author-runs, the run New run → Write a test starts);
// the panel follows it and hands its draft to the editor, where it is checked and saved like any
// test. Guarded environments are not offered: tests are written where nothing real is at stake.

const emit = defineEmits<{
  draft: [
    draft: { file: string; yaml: string; verified: boolean; env: string }
  ];
}>();

// What a description of a test may be (startAuthorRunRequestSchema).
const GOAL_MIN = 5;
const GOAL_MAX = 500;

const ids = { goal: useId(), env: useId() };
const goal = ref("");
const runId = ref<string | null>(null);
const starting = ref(false);
const failure = ref<string | null>(null);
const answer = ref<IAuthorAnswer | null>(null);

const authoring = computed(() => consoleConfig.value?.authoring ?? null);
const environments = computed(() =>
  (consoleConfig.value?.environments ?? []).filter(
    (environment) => !environment.guarded
  )
);
const environment = ref<string | null>(null);
watch(
  environments,
  (list) => {
    if (
      environment.value === null ||
      !list.some((entry) => entry.name === environment.value)
    ) {
      const preferred = consoleConfig.value?.defaultEnvironment;
      environment.value =
        list.find((entry) => entry.name === preferred)?.name ??
        list[0]?.name ??
        null;
    }
  },
  { immediate: true }
);

const permission = computed(() =>
  environment.value === null ? null : mayActOn(environment.value)
);
const refusal = computed((): string | null => {
  if (authoring.value !== null && !authoring.value.available) {
    return (
      authoring.value.reason ?? "This console does not write tests with AI."
    );
  }
  if (environments.value.length === 0) {
    return "Every environment here is guarded: tests are written on one that is not.";
  }
  return permission.value === null ? null : refusalOf(permission.value);
});

const run = computed(() =>
  runId.value === null ? undefined : runWithId(runId.value)
);
const finished = computed(
  () => run.value !== undefined && isFinishedStatus(run.value.status)
);
const writing = computed(() => runId.value !== null && !finished.value);

const canStart = computed(
  () =>
    refusal.value === null &&
    environment.value !== null &&
    !starting.value &&
    !writing.value &&
    goal.value.trim().length >= GOAL_MIN
);

// A description is one paragraph: a line break (typed or pasted) becomes a space.
function setGoal(value: string | number): void {
  goal.value = String(value).replace(/\p{Cc}+/gu, " ");
}

async function start(): Promise<void> {
  if (environment.value === null) {
    return;
  }
  starting.value = true;
  failure.value = null;
  answer.value = null;
  try {
    const record = await postJson(
      "/api/author-runs",
      { env: environment.value, goal: goal.value.trim() },
      runRecordSchema
    );
    upsertRun(record);
    runId.value = record.id;
    followRun(record.id);
  } catch (error) {
    failure.value = messageOf(error);
  } finally {
    starting.value = false;
  }
}

watch(finished, async (done) => {
  const env = run.value?.env;
  if (!done || runId.value === null || env === undefined) {
    return;
  }
  try {
    answer.value = await getJson(
      `/api/runs/${encodeURIComponent(runId.value)}/author`,
      authorAnswerSchema
    );
    const draft = answer.value.draft;
    if (draft !== null) {
      emit("draft", {
        file: draft.file,
        yaml: draft.yaml,
        verified: answer.value.result?.verification?.verified === true,
        env,
      });
    }
  } catch (error) {
    failure.value = messageOf(error);
  }
});

/** What the AI is doing now: the newest step of the run's test, as its events tell it. */
const lastStep = computed((): { title: string; count: number } | null => {
  if (runId.value === null || liveRun.runId !== runId.value) {
    return null;
  }
  const testId = liveRun.order.at(-1);
  const steps = testId === undefined ? [] : liveRun.tests[testId]?.steps ?? [];
  const step = steps.at(-1);
  return step === undefined ? null : { title: step.title, count: steps.length };
});

const STATUS_WORDS: Partial<Record<string, string>> = {
  queued: "Waiting for the environment to be free…",
  preparing: "Getting the run ready…",
  starting: "Starting the browser…",
  stopping: "Stopping…",
};

const result = computed(() => answer.value?.result ?? null);
const OUTCOME_WORDS: Record<"done" | "impossible" | "incomplete", string> = {
  done: "Written",
  impossible: "Not possible",
  incomplete: "Not finished",
};

onBeforeUnmount(() => {
  if (runId.value !== null && followedRunId.value === runId.value) {
    followRun(null);
  }
});
</script>

<template>
  <section class="grid gap-3 rounded-md border p-4" aria-label="Write with AI">
    <div class="grid gap-2">
      <Label :for="ids.goal">What to check</Label>
      <Textarea
        :id="ids.goal"
        :model-value="goal"
        :maxlength="GOAL_MAX"
        :disabled="writing"
        class="min-h-20 resize-none"
        placeholder="On a phone, the menu leads to the pricing page and its plans are shown"
        @update:model-value="setGoal"
        @keydown.enter.exact.prevent="canStart && start()"
      />
      <p class="text-xs text-muted-foreground">
        In plain words, like you would tell a tester. AI walks it in the
        browser, keeps what worked, adds the checks that prove it and runs the
        test once; the draft lands in the editor below.
      </p>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <Label :for="ids.env" class="text-sm text-muted-foreground"
        >Environment</Label
      >
      <Select v-model="environment" :disabled="writing">
        <SelectTrigger :id="ids.env" size="sm" class="w-40">
          <SelectValue placeholder="An environment" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem
            v-for="entry in environments"
            :key="entry.name"
            :value="entry.name"
          >
            {{ entry.name }}
          </SelectItem>
        </SelectContent>
      </Select>
      <Button size="sm" class="ml-auto" :disabled="!canStart" @click="start">
        {{ starting ? "Starting…" : writing ? "Writing…" : "Write the test" }}
      </Button>
    </div>

    <p v-if="refusal !== null" class="text-xs text-muted-foreground">
      {{ refusal }}
    </p>
    <p v-if="failure !== null" class="text-sm text-fail">{{ failure }}</p>

    <div
      v-if="runId !== null"
      class="flex flex-wrap items-center gap-2 text-sm"
      aria-live="polite"
    >
      <template v-if="writing">
        <LoaderIcon class="size-4 animate-spin text-run" aria-hidden="true" />
        <span class="text-muted-foreground">
          <template v-if="run !== undefined && STATUS_WORDS[run.status]">
            {{ STATUS_WORDS[run.status] }}
          </template>
          <template v-else-if="lastStep !== null">
            Step {{ lastStep.count }}: {{ lastStep.title }}
          </template>
          <template v-else>Writing…</template>
        </span>
      </template>
      <template v-else-if="result !== null">
        <span class="font-medium">{{ OUTCOME_WORDS[result.outcome] }}</span>
        <span class="text-muted-foreground">— {{ result.summary }}</span>
      </template>
      <template v-else-if="finished && answer !== null">
        <span class="text-fail">The run wrote no result: see its log.</span>
      </template>
      <RouterLink
        :to="runPath(runId)"
        target="_blank"
        class="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:underline"
      >
        Open the run
        <ExternalLinkIcon class="size-3" aria-hidden="true" />
      </RouterLink>
    </div>

    <p
      v-if="result?.verification"
      class="flex items-center gap-1.5 text-sm"
      :class="result.verification.verified ? 'text-pass' : 'text-fail'"
    >
      <CheckIcon
        v-if="result.verification.verified"
        class="size-4"
        aria-hidden="true"
      />
      <XIcon v-else class="size-4" aria-hidden="true" />
      {{ result.verification.verified ? "Verified" : "Not verified" }}:
      {{ result.verification.why }}
    </p>
  </section>
</template>
