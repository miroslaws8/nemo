<script setup lang="ts">
import { fileIssueAnswerSchema, issueDraftSchema } from "@shared/api";
import type {
  IFileIssueAnswer,
  IFileIssueRequest,
  IIssueDraft,
  IIssueProposal,
  IRunRecord,
  ITrackerInfo,
} from "@shared/types";
import { computed, ref, useId, watch } from "vue";
import { messageOf, postJson } from "@/lib/api";
import { hideBroken } from "@/lib/images";
import { isServedRunFile, runFileUrl } from "@/lib/paths";
import { mayReadFilesOf } from "@/state/access";
import { issueFiled, refreshIssues } from "@/state/issues";
import NoteBanner from "./NoteBanner.vue";
import ScreenshotPreview from "./ScreenshotPreview.vue";
import TrackerField from "./TrackerField.vue";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Label } from "./ui/label";
import { Skeleton } from "./ui/skeleton";
import { Switch } from "./ui/switch";

// A failure of a run as an issue, for a person to check before it is filed: the tracker's format
// filled from the run (POST …/draft reads the tracker, changes nothing), every field editable, the
// screenshot with a switch to leave it out. Only Create (or Add a comment, when the tracker has an
// open issue for this failure already) sends anything to the tracker, once per click; after a
// failed one the draft is asked again before another click may send.

const props = defineProps<{
  run: IRunRecord;
  proposal: IIssueProposal;
  tracker: ITrackerInfo;
}>();

const open = defineModel<boolean>("open", { default: false });

const uid = useId();
const draft = ref<IIssueDraft | null>(null);
const loadError = ref<string | null>(null);
const values = ref<Record<string, string>>({});
const attachScreenshot = ref(true);
const sending = ref(false);
const sendError = ref<string | null>(null);
const answer = ref<IFileIssueAnswer | null>(null);
// After a failed Create or comment the draft is asked again (refresh): nothing goes out meanwhile,
// nor while that check itself failed.
const refreshing = ref(false);
const refreshError = ref<string | null>(null);

const base = computed(
  () => `/api/trackers/${encodeURIComponent(props.tracker.kind)}`
);

// Each opening loads again: an answer to an older one is dropped.
let loadTicket = 0;

function fetchDraft(): Promise<IIssueDraft> {
  return postJson(
    `${base.value}/draft`,
    { runId: props.run.id, fingerprint: props.proposal.fingerprint },
    issueDraftSchema
  );
}

function draftValues(loaded: IIssueDraft): Record<string, string> {
  return Object.fromEntries(
    loaded.fields.map((field) => [field.id, field.value])
  );
}

async function load(): Promise<void> {
  loadTicket += 1;
  const ticket = loadTicket;
  draft.value = null;
  loadError.value = null;
  sendError.value = null;
  answer.value = null;
  refreshing.value = false;
  refreshError.value = null;
  try {
    const loaded = await fetchDraft();
    if (ticket !== loadTicket) {
      return;
    }
    draft.value = loaded;
    values.value = draftValues(loaded);
    attachScreenshot.value = loaded.attachScreenshot;
  } catch (failure) {
    if (ticket === loadTicket) {
      loadError.value = messageOf(failure);
    }
  }
}

/**
 * The draft asked again after a failed Create or comment: the tracker may have made the issue all
 * the same (its answer timed out), and a blind second click would make another. The fresh draft
 * brings the open issue (duplicate) and the run's record (filed); the person's values and the
 * screenshot switch stay as they are.
 */
async function refresh(): Promise<void> {
  loadTicket += 1;
  const ticket = loadTicket;
  refreshing.value = true;
  refreshError.value = null;
  try {
    const loaded = await fetchDraft();
    if (ticket !== loadTicket) {
      return;
    }
    draft.value = loaded;
    values.value = { ...draftValues(loaded), ...values.value };
  } catch (failure) {
    if (ticket === loadTicket) {
      refreshError.value = messageOf(failure);
    }
  } finally {
    if (ticket === loadTicket) {
      refreshing.value = false;
    }
  }
}

watch(
  open,
  (isOpen) => {
    if (isOpen) {
      void load();
    } else {
      loadTicket += 1;
    }
  },
  { immediate: true }
);

function valueOf(fieldId: string): string {
  return Object.hasOwn(values.value, fieldId)
    ? values.value[fieldId] ?? ""
    : "";
}

function setValue(fieldId: string, text: string): void {
  values.value = { ...values.value, [fieldId]: text };
}

// The required fields left empty, as the server counts them (a labels field always gets the
// console's label): Create waits for them; a comment does not use the fields.
const missing = computed(() =>
  (draft.value?.fields ?? [])
    .filter(
      (field) =>
        field.required &&
        field.type !== "labels" &&
        valueOf(field.id).trim() === ""
    )
    .map((field) => field.name)
);

function problemsOf(field: IIssueDraft["fields"][number]): string[] {
  return missing.value.includes(field.name)
    ? [`${field.name} is required: give it a value.`]
    : [];
}

// The screenshot shows through the run's files (prod's take an operator).
const screenshotUrl = computed(() => {
  const shot = draft.value?.screenshot ?? null;
  return shot !== null &&
    isServedRunFile(shot.path) &&
    mayReadFilesOf(props.run.env).allowed
    ? runFileUrl(props.run.id, shot.path)
    : null;
});

const duplicate = computed(() => draft.value?.duplicate ?? null);
const filedAlready = computed(() => draft.value?.filed ?? null);
const done = computed(() => answer.value !== null);
// Busy: a click is on its way, or the draft is being checked again after a failed one (or that
// check failed: what the tracker holds is not known).
const busy = computed(
  () => sending.value || refreshing.value || refreshError.value !== null
);
const mayCreate = computed(
  () =>
    draft.value !== null &&
    filedAlready.value === null &&
    !done.value &&
    !busy.value &&
    missing.value.length === 0
);
const mayComment = computed(
  () =>
    duplicate.value !== null &&
    filedAlready.value === null &&
    !done.value &&
    !busy.value
);

async function send(commentOn: string | null): Promise<void> {
  const current = draft.value;
  if (current === null || sending.value || done.value) {
    return;
  }
  if (commentOn === null ? !mayCreate.value : !mayComment.value) {
    return;
  }
  const request: IFileIssueRequest = {
    runId: props.run.id,
    fingerprint: props.proposal.fingerprint,
    values: Object.fromEntries(
      current.fields.map((field) => [field.id, valueOf(field.id)])
    ),
    attachScreenshot: current.screenshot !== null && attachScreenshot.value,
    commentOn,
  };
  sending.value = true;
  sendError.value = null;
  try {
    const filed = await postJson(
      `${base.value}/issues`,
      request,
      fileIssueAnswerSchema
    );
    answer.value = filed;
    void issueFiled(filed.issue);
  } catch (failure) {
    sendError.value = messageOf(failure);
    // Someone else may have filed it meanwhile ("Already filed as …"): the run's list says so.
    void refreshIssues(props.run.id);
    // The tracker may have made it all the same: asked again before another click may send.
    void refresh();
  } finally {
    sending.value = false;
  }
}

const ACTION_WORDS: Record<IFileIssueAnswer["issue"]["action"], string> = {
  created: "Created",
  commented: "Commented on",
};

const ATTACHMENT_FAILED: Record<IFileIssueAnswer["issue"]["action"], string> = {
  created: "The issue was created, the screenshot was not attached.",
  commented: "The comment was added, the screenshot was not attached.",
};
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      class="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl"
    >
      <DialogHeader>
        <DialogTitle>Issue in {{ tracker.label }}</DialogTitle>
        <DialogDescription class="break-words">
          {{ proposal.title }}: {{ proposal.problem }}
        </DialogDescription>
      </DialogHeader>

      <div class="grid min-w-0 gap-5 text-sm">
        <div
          v-if="draft === null && loadError === null"
          class="grid gap-3"
          aria-busy="true"
        >
          <p class="text-muted-foreground">
            Filling the format and asking {{ tracker.label }} for an open issue
            of this failure…
          </p>
          <Skeleton class="h-8 w-full" />
          <Skeleton class="h-32 w-full" />
          <Skeleton class="h-24 w-2/3" />
        </div>

        <div
          v-else-if="loadError !== null"
          class="flex flex-wrap items-start gap-x-3 gap-y-2"
        >
          <NoteBanner tone="fail" alert class="min-w-0 flex-1">{{
            loadError
          }}</NoteBanner>
          <Button size="sm" variant="outline" @click="load()">Try again</Button>
        </div>

        <template v-else-if="draft !== null">
          <p v-if="filedAlready !== null">
            This run's failure is filed already:
            <a
              :href="filedAlready.url"
              target="_blank"
              rel="noreferrer"
              class="rounded-sm font-medium text-run underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
              >{{ filedAlready.key }} ↗</a
            >
          </p>
          <p
            v-else-if="duplicate !== null && !done"
            class="rounded-md bg-run/10 px-3 py-2"
          >
            {{ tracker.label }} has an open issue for this failure:
            <a
              :href="duplicate.url"
              target="_blank"
              rel="noreferrer"
              class="rounded-sm font-medium text-run underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
              >{{ duplicate.key }} ↗</a
            >
            <span class="text-muted-foreground"> ({{ duplicate.summary }})</span
            >. A comment there says this run saw it too.
          </p>

          <NoteBanner
            v-if="missing.length > 0 && filedAlready === null && !done"
            tone="flaky"
          >
            Required, but empty: {{ missing.join(", ") }}. Fill
            {{ missing.length === 1 ? "it" : "them" }} in to create the issue.
          </NoteBanner>

          <section
            v-if="!done && filedAlready === null"
            :aria-labelledby="`${uid}-fields`"
            class="grid gap-5"
          >
            <h3 :id="`${uid}-fields`" class="sr-only">Fields</h3>
            <p v-if="draft.fields.length === 0" class="text-muted-foreground">
              This issue type has no fields to fill.
            </p>
            <TrackerField
              v-for="field in draft.fields"
              :key="field.id"
              :field="field"
              :model-value="valueOf(field.id)"
              :disabled="sending || refreshing"
              :problems="problemsOf(field)"
              @update:model-value="(text) => setValue(field.id, text)"
            />
            <p class="text-xs text-muted-foreground">
              The issue also gets the label
              <code class="font-mono text-foreground">{{ draft.label }}</code
              >: it finds the issue again when this failure comes back.
            </p>

            <div v-if="draft.screenshot !== null" class="grid gap-2">
              <div class="flex items-start gap-3">
                <Switch
                  :id="`${uid}-screenshot`"
                  :model-value="attachScreenshot"
                  :disabled="sending || refreshing"
                  class="mt-0.5"
                  @update:model-value="(on) => (attachScreenshot = on)"
                />
                <div class="grid gap-0.5">
                  <Label :for="`${uid}-screenshot`"
                    >Attach the screenshot</Label
                  >
                  <p class="text-xs text-muted-foreground">
                    Only this image goes with the issue: never a trace or a
                    report.
                  </p>
                </div>
              </div>
              <ScreenshotPreview
                v-if="screenshotUrl !== null"
                :shots="[{ url: screenshotUrl, title: proposal.title }]"
                class="block w-fit rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                :class="attachScreenshot ? '' : 'opacity-40'"
              >
                <img
                  :src="screenshotUrl"
                  :alt="`The failure's screenshot: ${proposal.title}`"
                  class="max-h-72 max-w-full rounded-md border border-border"
                  @error="hideBroken"
                />
              </ScreenshotPreview>
            </div>
            <p v-else class="text-xs text-muted-foreground">
              This failure has no screenshot to attach.
            </p>
          </section>

          <div v-if="answer !== null" class="grid gap-1.5" aria-live="polite">
            <p class="font-medium text-pass">
              {{ ACTION_WORDS[answer.issue.action] }}
              <a
                :href="answer.issue.url"
                target="_blank"
                rel="noreferrer"
                class="rounded-sm text-run underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
                >{{ answer.issue.key }} ↗</a
              >
            </p>
            <p v-if="answer.attachmentFailed" class="text-fail">
              {{ ATTACHMENT_FAILED[answer.issue.action] }}
            </p>
          </div>

          <NoteBanner v-if="sendError !== null" tone="fail" alert>{{
            sendError
          }}</NoteBanner>
          <p
            v-if="refreshing"
            class="text-xs text-muted-foreground"
            aria-live="polite"
          >
            Asking {{ tracker.label }} whether the issue was made all the same…
          </p>
          <div
            v-else-if="refreshError !== null"
            class="flex flex-wrap items-start gap-x-3 gap-y-2"
          >
            <NoteBanner tone="flaky" alert class="min-w-0 flex-1">
              {{ tracker.label }} could not say whether the issue was made ({{
                refreshError
              }}). Check again before sending: another click could make a second
              one.
            </NoteBanner>
            <Button size="sm" variant="outline" @click="refresh()"
              >Check again</Button
            >
          </div>
        </template>
      </div>

      <DialogFooter>
        <DialogClose as-child>
          <Button variant="outline">{{
            done || filedAlready !== null ? "Close" : "Cancel"
          }}</Button>
        </DialogClose>
        <template v-if="draft !== null && !done && filedAlready === null">
          <template v-if="duplicate !== null">
            <Button
              variant="outline"
              :disabled="!mayCreate"
              @click="send(null)"
            >
              Create a new one anyway
            </Button>
            <Button :disabled="!mayComment" @click="send(duplicate.key)">
              {{ sending ? "Sending…" : `Add a comment to ${duplicate.key}` }}
            </Button>
          </template>
          <Button v-else :disabled="!mayCreate" @click="send(null)">
            {{ sending ? "Creating…" : "Create" }}
          </Button>
        </template>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
