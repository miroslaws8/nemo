<script setup lang="ts">
import { issueDraftSchema } from "@shared/api";
import type {
  IDraftRequest,
  IIssueDraft,
  IIssueTemplate,
  ITrackerKind,
} from "@shared/types";
import { computed, ref, useId, watch } from "vue";
import { messageOf, postJson } from "@/lib/api";
import { mayDraftIssues } from "@/state/access";
import type { IPermission, IPreviewFailure } from "@/types";
import DisabledReason from "./DisabledReason.vue";
import NoteBanner from "./NoteBanner.vue";
import { Button } from "./ui/button";

// One tracker's format on the failure the page's picker chose (PreviewFailurePicker), rendered by
// the server as an issue draft. Nothing is sent to the tracker. Someone who may change the format
// previews the one in the form, saved or not, once nothing known here keeps it from being saved;
// anyone else the saved one.

const props = defineProps<{
  kind: ITrackerKind;
  // The format in the form; null while it is not complete (no project, no issue type).
  template: IIssueTemplate | null;
  saved: IIssueTemplate | null;
  editing: IPermission;
  // What keeps the form from being saved (a required field empty, an unknown placeholder).
  blocking: string | null;
  failure: IPreviewFailure | null;
}>();

const headingId = useId();
const draft = ref<IIssueDraft | null>(null);
const busy = ref(false);
const problem = ref<string | null>(null);

watch(
  () => props.failure,
  () => {
    draft.value = null;
    problem.value = null;
  }
);

// Why Preview is greyed out: the role, the format, or no failure picked yet.
const reason = computed<string | null>(() => {
  if (props.editing.allowed) {
    if (props.blocking !== null) {
      return props.blocking;
    }
    if (props.template === null) {
      return "Pick the project and the issue type first.";
    }
  } else {
    const drafting = mayDraftIssues();
    if (!drafting.allowed) {
      return drafting.reason;
    }
    if (props.saved === null) {
      return "No format is saved yet.";
    }
  }
  return props.failure === null
    ? "Pick a run and one of its failures first."
    : null;
});

async function preview(): Promise<void> {
  const failure = props.failure;
  if (reason.value !== null || failure === null || busy.value) {
    return;
  }
  const request: IDraftRequest = {
    runId: failure.runId,
    fingerprint: failure.fingerprint,
  };
  if (props.editing.allowed && props.template !== null) {
    request.template = props.template;
  }
  busy.value = true;
  problem.value = null;
  try {
    draft.value = await postJson(
      `/api/trackers/${encodeURIComponent(props.kind)}/draft`,
      request,
      issueDraftSchema
    );
  } catch (error) {
    draft.value = null;
    problem.value = messageOf(error);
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
  <section :aria-labelledby="headingId" class="grid gap-4">
    <div class="grid gap-1">
      <h3 :id="headingId" class="text-sm font-semibold">Preview</h3>
      <p class="text-xs text-muted-foreground">
        This format on a failure of a recent run, as the issue would be drafted.
        Nothing is sent to the tracker.
      </p>
    </div>

    <slot />

    <div class="flex flex-wrap items-center gap-3">
      <DisabledReason v-slot="{ describedBy }" :reason="reason">
        <Button
          size="sm"
          variant="outline"
          :disabled="reason !== null || busy"
          :aria-describedby="describedBy"
          @click="preview()"
        >
          {{ busy ? "Rendering…" : "Preview" }}
        </Button>
      </DisabledReason>
      <!-- The reason is the button's description already: shown here, not read twice. -->
      <p
        class="min-w-0 flex-1 text-xs text-muted-foreground"
        :aria-hidden="reason !== null ? 'true' : undefined"
      >
        {{
          reason ??
          (editing.allowed
            ? "Renders the form as it is, saved or not."
            : "Renders the saved format.")
        }}
      </p>
    </div>

    <NoteBanner v-if="problem !== null" tone="fail" alert>{{
      problem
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
