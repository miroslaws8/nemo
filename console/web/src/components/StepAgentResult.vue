<script setup lang="ts">
import { CameraIcon, ChevronRightIcon, GemIcon } from "@lucide/vue";
import {
  asTestFile,
  crystallizedCounts,
  keptTestPath,
} from "@shared/agent-step";
import type { IStepAgent } from "@shared/types";
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import { Button } from "@/components/ui/button";
import { reportBody } from "@/lib/agent-check";
import { hideBroken } from "@/lib/images";
import { editTestPath, isServedRunFile, runFileUrl } from "@/lib/paths";
import { mayEditTests, refusalOf } from "@/state/access";
import { testStart } from "@/state/dialogs";
import { AGENT_STEP_LOOKS, TONE_CLASSES } from "@/lib/status";
import AgentReport from "./AgentReport.vue";
import CopyButton from "./CopyButton.vue";
import DisabledReason from "./DisabledReason.vue";
import ScreenshotPreview from "./ScreenshotPreview.vue";
import StatusGlyph from "./StatusGlyph.vue";
import StepAiCheck from "./StepAiCheck.vue";

// What an `agent` step did, under its step's row: how it ended (and why), the skill it ran (the
// repo's, the console's store's version, or the agent's part written in the test), each check the
// skill recorded as an ai_check's row shows it, the screenshots it saved, and Hermes's report,
// folded until asked for. A step with `crystallize: true` says what came of it: "Keep as a test"
// opens the test it made (verified by a plain run) in the test editor, to save like any test.

const props = defineProps<{
  runId: string;
  agent: IStepAgent;
  // The test it is a step of: its YAML file (tests/…, store:…) and its title.
  testFile: string | null;
  testTitle: string;
  // The screenshots may be opened (prod's take an operator).
  filesAllowed: boolean;
}>();

const reportOpen = ref(false);
const router = useRouter();
const editing = computed(() => mayEditTests());

const crystallized = computed(() => props.agent.crystallized);

function keepAsTest(): void {
  const made = crystallized.value;
  if (made === null || made.yaml === null) {
    return;
  }
  testStart.value = {
    path: keptTestPath(props.testFile, props.testTitle),
    yaml: asTestFile(made.yaml),
    note: "Crystallized from what the agent did, and verified by a plain run of its own. Read it, then save it.",
  };
  void router.push(editTestPath(null));
}

const look = computed(() => AGENT_STEP_LOOKS[props.agent.note.outcome]);

const skill = computed(() => {
  const note = props.agent.note;
  if (note.inline === true) {
    return "written in the test";
  }
  return note.origin === "store"
    ? `${note.skill} v${note.version ?? "?"} (the console's store)`
    : note.skill;
});

const report = computed(() =>
  props.agent.note.report === null ? "" : props.agent.note.report
);
const body = computed(() => reportBody(report.value));

// Each screenshot with the address it opens at; null: it may not be opened here.
const shots = computed(() =>
  props.agent.shots.map((shot) => ({
    ...shot,
    url:
      props.filesAllowed && isServedRunFile(shot.path)
        ? runFileUrl(props.runId, shot.path)
        : null,
  }))
);
// Those that may be opened, to go through once one is open.
const previews = computed(() =>
  shots.value.flatMap(({ name, url }) =>
    url === null ? [] : [{ url, title: name }]
  )
);
</script>

<template>
  <div class="mt-0.5 space-y-1 text-xs">
    <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span
        class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5"
        :class="TONE_CLASSES[look.tone].soft"
      >
        <StatusGlyph :glyph="look.glyph" :tone="look.tone" class="size-3" />
        <span class="font-medium text-foreground">{{ look.label }}</span>
      </span>
      <span class="text-muted-foreground">{{ skill }}</span>
      <span
        v-if="agent.note.model !== null"
        class="font-mono text-muted-foreground"
        >{{ agent.note.model }}</span
      >
    </p>
    <p
      v-if="agent.note.reason !== null"
      class="break-words text-muted-foreground"
    >
      {{ agent.note.reason }}
    </p>
    <StepAiCheck
      v-for="(check, index) in agent.checks"
      :key="index"
      :run-id="runId"
      :check="check"
      :files-allowed="filesAllowed"
    />
    <ul
      v-if="shots.length > 0"
      class="flex flex-wrap gap-1.5 pt-0.5"
      aria-label="The agent's screenshots"
    >
      <li v-for="shot in shots" :key="shot.name">
        <ScreenshotPreview
          v-if="shot.url !== null"
          :shots="previews"
          :start="previews.findIndex((preview) => preview.url === shot.url)"
          :title="shot.name"
          class="block overflow-hidden rounded-sm border bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <img
            :src="shot.url"
            :alt="`Screenshot: ${shot.name}`"
            class="h-16 w-24 object-contain object-top"
            loading="lazy"
            @error="hideBroken"
          />
        </ScreenshotPreview>
        <span
          v-else
          :title="`${shot.name}: this environment's files take a higher role`"
          class="grid h-16 w-24 place-items-center rounded-sm border border-dashed text-muted-foreground opacity-60"
        >
          <CameraIcon class="size-4" aria-hidden="true" />
          <span class="sr-only">{{ shot.name }} (not shown to you)</span>
        </span>
      </li>
    </ul>
    <div
      v-if="crystallized !== null"
      class="flex flex-wrap items-center gap-x-2 gap-y-1"
    >
      <template v-if="crystallized.outcome === 'verified'">
        <DisabledReason v-slot="{ describedBy }" :reason="refusalOf(editing)">
          <Button
            size="xs"
            variant="outline"
            :disabled="!editing.allowed"
            :aria-describedby="describedBy"
            @click="keepAsTest"
          >
            <GemIcon aria-hidden="true" />
            Keep as a test
          </Button>
        </DisabledReason>
        <span class="text-muted-foreground"
          >Crystallized: {{ crystallizedCounts(crystallized) }}, verified by a
          plain run{{
            crystallized.dropped.length === 0
              ? ""
              : ` (dropped ${crystallized.dropped.join("; ")})`
          }}</span
        >
      </template>
      <span v-else class="break-words text-muted-foreground"
        >Not crystallized: {{ crystallized.why }}</span
      >
    </div>
    <div v-if="body !== ''">
      <div class="flex items-center gap-1">
        <button
          type="button"
          class="-mx-1 inline-flex items-center gap-1 rounded-sm px-1 py-0.5 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          :aria-expanded="reportOpen"
          @click="reportOpen = !reportOpen"
        >
          <ChevronRightIcon
            class="size-3 transition-transform"
            :class="reportOpen ? 'rotate-90' : ''"
            aria-hidden="true"
          />
          The agent's report
        </button>
        <CopyButton :text="report" label="Copy the report" />
      </div>
      <AgentReport
        v-if="reportOpen"
        class="mt-1 mb-2 max-w-3xl rounded-md border bg-card px-3 py-2"
        :text="body"
      />
    </div>
  </div>
</template>
