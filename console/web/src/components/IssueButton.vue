<script setup lang="ts">
import { ChevronDownIcon } from "@lucide/vue";
import type { IIssueProposal, IRunRecord, ITrackerInfo } from "@shared/types";
import { computed, ref } from "vue";
import { isFinishedStatus } from "@/lib/status";
import { mayFileIssuesOn } from "@/state/access";
import { fileableTrackers, issuesFiledFor } from "@/state/issues";
import DisabledReason from "./DisabledReason.vue";
import IssueDraftDialog from "./IssueDraftDialog.vue";
import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

// A failure of a run that is over, as an issue: **Issue in Jira** opens its draft (a menu picks
// the tracker when two are set up). Once filed, the issue's key links to it instead. Nothing
// shows while the run goes or no tracker has a format; greyed, with why, for a role that may not
// act on the run's environment (prod takes an operator).

const props = defineProps<{ run: IRunRecord; proposal: IIssueProposal }>();

const filed = computed(() =>
  issuesFiledFor(props.run.id, props.proposal.fingerprint)
);
const shown = computed(
  () => isFinishedStatus(props.run.status) && fileableTrackers.value.length > 0
);
const permission = computed(() => mayFileIssuesOn(props.run.env));
const reason = computed(() =>
  permission.value.allowed ? null : permission.value.reason
);
const onlyTracker = computed(() =>
  fileableTrackers.value.length === 1 ? fileableTrackers.value[0] : undefined
);

const drafting = ref<ITrackerInfo | null>(null);
const dialogOpen = ref(false);

function draftIn(tracker: ITrackerInfo): void {
  if (!permission.value.allowed) {
    return;
  }
  drafting.value = tracker;
  dialogOpen.value = true;
}
</script>

<template>
  <span v-if="filed.length > 0" class="inline-flex shrink-0 gap-2">
    <a
      v-for="issue in filed"
      :key="issue.tracker"
      :href="issue.url"
      target="_blank"
      rel="noreferrer"
      class="rounded-sm text-xs font-medium whitespace-nowrap text-run underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
      :title="`${
        issue.action === 'created' ? 'Filed' : 'Commented on'
      } for this failure${issue.by === null ? '' : ` by ${issue.by}`}`"
      >{{ issue.key }} ↗</a
    >
  </span>
  <DisabledReason
    v-else-if="shown"
    v-slot="{ describedBy }"
    :reason="reason"
    class="shrink-0"
  >
    <Button
      v-if="onlyTracker !== undefined"
      size="xs"
      variant="outline"
      :disabled="reason !== null"
      :aria-describedby="describedBy"
      @click="draftIn(onlyTracker)"
    >
      Issue in {{ onlyTracker.label }}
    </Button>
    <DropdownMenu v-else>
      <DropdownMenuTrigger as-child>
        <Button
          size="xs"
          variant="outline"
          :disabled="reason !== null"
          :aria-describedby="describedBy"
        >
          File an issue
          <ChevronDownIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          v-for="tracker in fileableTrackers"
          :key="tracker.kind"
          @select="draftIn(tracker)"
        >
          In {{ tracker.label }}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </DisabledReason>
  <!-- Outside the button: it stays open on its result once the key shows instead. -->
  <IssueDraftDialog
    v-if="drafting !== null"
    :key="drafting.kind"
    v-model:open="dialogOpen"
    :run="run"
    :proposal="proposal"
    :tracker="drafting"
  />
</template>
