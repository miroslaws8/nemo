<script setup lang="ts">
import {
  issueTemplateSchema,
  trackerChoicesSchema,
  trackerFieldsSchema,
} from "@shared/api";
import { PLACEHOLDERS } from "@shared/issue-placeholders";
import type {
  IIssueTemplate,
  ITrackerFieldType,
  ITrackerInfo,
  ITrackerKind,
} from "@shared/types";
import { computed, onMounted, ref, useId } from "vue";
import { toast } from "vue-sonner";
import { getJson, messageOf, postJson } from "@/lib/api";
import type { IPermission, ITrackerChoice, ITrackerField } from "@/types";
import DisabledReason from "./DisabledReason.vue";
import NoteBanner from "./NoteBanner.vue";
import TrackerPreview from "./TrackerPreview.vue";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { Skeleton } from "./ui/skeleton";
import { Switch } from "./ui/switch";
import { Textarea } from "./ui/textarea";

// The format of one tracker's issues: its project (ClickUp: list), the issue type, and the text of
// each field of that type, read from the tracker (required fields first). Text fields take
// ${…} placeholders. The console checks it again when it is saved; what it finds here is marked
// under each field first: a required field left empty, a placeholder that does not exist.

const props = defineProps<{ tracker: ITrackerInfo; editing: IPermission }>();

// What the tracker calls the place its issues go.
const PROJECT_WORDS: Record<ITrackerKind, { label: string; pick: string }> = {
  jira: { label: "Project", pick: "A project" },
  clickup: { label: "List", pick: "A list" },
};

// What a fresh format starts with, by field id.
const DEFAULT_TEXTS = new Map<string, string>([
  ["summary", "[${env}] ${title}: ${problem}"],
  [
    "description",
    [
      "**Environment:** ${env} · ${branch} · ${commit}",
      "**Run:** ${run.url}",
      "**Test:** ${test.title} (${test.file}:${test.line}) — step: ${step.title}",
      "",
      "${failure.message}",
      "",
      "${failure.tests}",
      "${agent.verdict}",
    ].join("\n"),
  ],
]);

// The control each type of field is filled with, and what to know about its text.
const FIELD_CONTROLS: Record<
  ITrackerFieldType,
  { control: "input" | "textarea" | "select" | "checks"; hint: string | null }
> = {
  text: { control: "input", hint: null },
  "rich-text": {
    control: "textarea",
    hint: "Markdown: headings, bold, lists, links and code.",
  },
  labels: {
    control: "input",
    hint: "Labels, comma-separated. The console adds its own (qa-…) to find the issue again.",
  },
  option: { control: "select", hint: null },
  options: { control: "checks", hint: null },
  number: { control: "input", hint: "A number." },
  user: { control: "input", hint: "The person's account id." },
  raw: { control: "input", hint: "JSON, as the tracker takes it." },
};

// A Select's item may not hold "": this one stands for no option (a tracker's ids have no spaces).
const LEAVE_EMPTY = "(leave empty)";
// The console's own pattern (server/trackers/issue-template.ts).
const PLACEHOLDER_PATTERN = /\$\{([^${}\n]+)\}/g;
const KNOWN_PLACEHOLDERS: ReadonlySet<string> = new Set(PLACEHOLDERS);

const uid = useId();
const words = PROJECT_WORDS[props.tracker.kind];
const base = `/api/trackers/${encodeURIComponent(props.tracker.kind)}`;

const saved = ref<IIssueTemplate | null>(props.tracker.template);
const project = ref(saved.value?.project ?? "");
const issueType = ref<string | null>(saved.value?.issueType ?? null);
const values = ref<Record<string, string>>({ ...saved.value?.fields });
const attachScreenshot = ref(saved.value?.attachScreenshot ?? true);

const projects = ref<ITrackerChoice[] | null>(null);
const issueTypes = ref<ITrackerChoice[] | null>(null);
const fields = ref<ITrackerField[] | null>(null);
const looking = ref(false);
const lookupError = ref<string | null>(null);
const saving = ref(false);
const saveError = ref<string | null>(null);

// Each pick starts a new lookup: an answer to an older one is dropped.
let lookupTicket = 0;
let failedStep: ((ticket: number) => Promise<void>) | null = null;

async function lookUp(step: (ticket: number) => Promise<void>): Promise<void> {
  lookupTicket += 1;
  const ticket = lookupTicket;
  lookupError.value = null;
  looking.value = true;
  try {
    await step(ticket);
  } catch (failure) {
    if (ticket === lookupTicket) {
      lookupError.value = messageOf(failure);
      failedStep = step;
    }
  } finally {
    if (ticket === lookupTicket) {
      looking.value = false;
    }
  }
}

function retryLookup(): void {
  if (failedStep !== null) {
    void lookUp(failedStep);
  }
}

async function loadProjects(ticket: number): Promise<void> {
  const listed = await getJson(`${base}/projects`, trackerChoicesSchema);
  if (ticket !== lookupTicket) {
    return;
  }
  projects.value = listed;
  if (project.value !== "") {
    await loadIssueTypes(ticket);
  }
}

async function loadIssueTypes(ticket: number): Promise<void> {
  issueTypes.value = null;
  fields.value = null;
  const query = new URLSearchParams({ project: project.value });
  const listed = await getJson(
    `${base}/issue-types?${query.toString()}`,
    trackerChoicesSchema
  );
  if (ticket !== lookupTicket) {
    return;
  }
  issueTypes.value = listed;
  const chosen = issueType.value;
  if (listed.length === 0) {
    issueType.value = null;
    await loadFields(ticket);
  } else if (
    chosen !== null &&
    listed.some((candidate) => candidate.id === chosen)
  ) {
    await loadFields(ticket);
  } else {
    issueType.value = null;
  }
}

async function loadFields(ticket: number): Promise<void> {
  fields.value = null;
  const query = new URLSearchParams({ project: project.value });
  if (issueType.value !== null) {
    query.set("issueType", issueType.value);
  }
  const listed = await getJson(
    `${base}/fields?${query.toString()}`,
    trackerFieldsSchema
  );
  if (ticket !== lookupTicket) {
    return;
  }
  fields.value = listed;
  fillDefaults(listed);
}

// A fresh format starts from the defaults; the saved one keeps what it says (an empty optional
// description stays empty), bar a required field the tracker has added since.
function fillDefaults(listed: ITrackerField[]): void {
  if (!props.editing.allowed) {
    return;
  }
  const savedTemplate = saved.value;
  const onSavedTarget =
    savedTemplate !== null &&
    savedTemplate.project === project.value &&
    savedTemplate.issueType === issueType.value;
  const next = { ...values.value };
  for (const field of listed) {
    const text = DEFAULT_TEXTS.get(field.id);
    if (
      text !== undefined &&
      valueOf(field.id).trim() === "" &&
      (field.required || !onSavedTarget)
    ) {
      next[field.id] = text;
    }
  }
  values.value = next;
}

onMounted(() => {
  void lookUp(loadProjects);
});

function pickProject(value: unknown): void {
  if (typeof value !== "string" || value === project.value) {
    return;
  }
  project.value = value;
  issueType.value = null;
  saveError.value = null;
  void lookUp(loadIssueTypes);
}

function pickIssueType(value: unknown): void {
  if (typeof value !== "string" || value === issueType.value) {
    return;
  }
  issueType.value = value;
  saveError.value = null;
  void lookUp(loadFields);
}

function valueOf(fieldId: string): string {
  return Object.hasOwn(values.value, fieldId)
    ? values.value[fieldId] ?? ""
    : "";
}

function setValue(fieldId: string, text: string): void {
  values.value = { ...values.value, [fieldId]: text };
}

function listOf(text: string): string[] {
  return text
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

function pickOption(field: ITrackerField, value: unknown): void {
  if (typeof value === "string") {
    setValue(field.id, value === LEAVE_EMPTY ? "" : value);
  }
}

function optionValue(field: ITrackerField): string {
  const text = valueOf(field.id).trim();
  return text === "" ? LEAVE_EMPTY : text;
}

// The picked options in the field's own order.
function toggleOption(
  field: ITrackerField,
  optionId: string,
  on: boolean
): void {
  const picked = new Set(listOf(valueOf(field.id)));
  if (on) {
    picked.add(optionId);
  } else {
    picked.delete(optionId);
  }
  setValue(
    field.id,
    field.options
      .filter((option) => picked.has(option.id))
      .map((option) => option.id)
      .join(", ")
  );
}

function unknownPlaceholders(text: string): string[] {
  const unknown = new Set<string>();
  for (const match of text.matchAll(PLACEHOLDER_PATTERN)) {
    const name = match[1];
    if (name !== undefined && !KNOWN_PLACEHOLDERS.has(name)) {
      unknown.add(name);
    }
  }
  return [...unknown];
}

// A labels field is never empty: the tracker always adds the fingerprint label to it.
function isMissing(field: ITrackerField): boolean {
  return (
    field.required && field.type !== "labels" && valueOf(field.id).trim() === ""
  );
}

function problemsOf(field: ITrackerField): string[] {
  const problems: string[] = [];
  if (isMissing(field)) {
    problems.push(`${field.name} is required: give it a value.`);
  }
  const unknown = unknownPlaceholders(valueOf(field.id));
  if (unknown.length > 0) {
    const names = unknown.map((name) => `\${${name}}`).join(", ");
    problems.push(
      `No placeholder ${names}: the list of placeholders has the ones there are.`
    );
  }
  return problems;
}

// Required fields first, each group in the tracker's order.
const orderedFields = computed(() =>
  fields.value === null
    ? null
    : [
        ...fields.value.filter((field) => field.required),
        ...fields.value.filter((field) => !field.required),
      ]
);

const hasIssueTypes = computed(
  () => issueTypes.value === null || issueTypes.value.length > 0
);

// The format as the form has it; null until it names where issues go and their fields are read.
const template = computed<IIssueTemplate | null>(() => {
  const listed = fields.value;
  if (project.value === "" || listed === null || issueTypes.value === null) {
    return null;
  }
  if (issueTypes.value.length > 0 && issueType.value === null) {
    return null;
  }
  return {
    project: project.value,
    issueType: issueTypes.value.length === 0 ? null : issueType.value,
    fields: Object.fromEntries(
      listed
        .filter((field) => valueOf(field.id).trim() !== "")
        .map((field) => [field.id, valueOf(field.id)])
    ),
    attachScreenshot: attachScreenshot.value,
  };
});

function sameTemplate(left: IIssueTemplate, right: IIssueTemplate): boolean {
  const entries = (shown: IIssueTemplate): string =>
    JSON.stringify(
      Object.entries(shown.fields).sort(([one], [other]) =>
        one.localeCompare(other)
      )
    );
  return (
    left.project === right.project &&
    left.issueType === right.issueType &&
    left.attachScreenshot === right.attachScreenshot &&
    entries(left) === entries(right)
  );
}

const unsaved = computed(() => {
  const current = template.value;
  return (
    current !== null &&
    (saved.value === null || !sameTemplate(current, saved.value))
  );
});

function namesOf(names: string[]): string {
  if (names.length <= 1) {
    return names.join("");
  }
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

// What keeps the form from being saved, in words; null: nothing.
const blocking = computed<string | null>(() => {
  if (project.value === "") {
    return `Pick ${words.pick.toLowerCase()} first.`;
  }
  if (issueTypes.value === null || fields.value === null) {
    return issueTypes.value !== null && issueType.value === null
      ? "Pick an issue type first."
      : "Reading its fields…";
  }
  const missing = fields.value.filter(isMissing).map((field) => field.name);
  if (missing.length > 0) {
    return `${namesOf(missing)} ${
      missing.length === 1 ? "is" : "are"
    } required: give ${missing.length === 1 ? "it" : "them"} a value.`;
  }
  const unknown = fields.value
    .filter((field) => unknownPlaceholders(valueOf(field.id)).length > 0)
    .map((field) => field.name);
  if (unknown.length > 0) {
    return `${namesOf(unknown)} ${
      unknown.length === 1 ? "has" : "have"
    } a placeholder that does not exist.`;
  }
  return null;
});

const saveReason = computed(() =>
  props.editing.allowed ? blocking.value : props.editing.reason
);

const stateWords = computed(() => {
  if (saved.value === null) {
    return "No format is saved yet: issues cannot be filed in this tracker until one is.";
  }
  return unsaved.value ? "Changes not saved yet." : "Saved.";
});

async function save(): Promise<void> {
  const current = template.value;
  if (current === null || saveReason.value !== null || saving.value) {
    return;
  }
  saving.value = true;
  saveError.value = null;
  try {
    saved.value = await postJson(
      `${base}/template`,
      current,
      issueTemplateSchema
    );
    toast.success(`${props.tracker.label} format saved`);
  } catch (failure) {
    saveError.value = messageOf(failure);
  } finally {
    saving.value = false;
  }
}

function controlId(field: ITrackerField): string {
  return `${uid}-field-${field.id}`;
}
</script>

<template>
  <div class="grid gap-6">
    <div
      v-if="lookupError !== null"
      class="flex flex-wrap items-start gap-x-3 gap-y-2"
    >
      <NoteBanner tone="fail" alert class="min-w-0 flex-1">{{
        lookupError
      }}</NoteBanner>
      <Button size="sm" variant="outline" @click="retryLookup()"
        >Try again</Button
      >
    </div>

    <div class="grid gap-4 sm:grid-cols-2">
      <div class="grid min-w-0 gap-1.5">
        <Label :for="`${uid}-project`">{{ words.label }}</Label>
        <Select
          :model-value="project"
          :disabled="!editing.allowed || projects === null"
          @update:model-value="pickProject"
        >
          <SelectTrigger :id="`${uid}-project`" class="w-full overflow-hidden">
            <SelectValue
              :placeholder="projects === null ? 'Reading…' : words.pick"
              class="min-w-0 truncate"
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem
              v-for="choice in projects ?? []"
              :key="choice.id"
              :value="choice.id"
            >
              {{ choice.name }} ({{ choice.id }})
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
      <!-- Hidden for a tracker without issue types (ClickUp). -->
      <div v-if="project !== '' && hasIssueTypes" class="grid min-w-0 gap-1.5">
        <Label :for="`${uid}-issue-type`">Issue type</Label>
        <Select
          :model-value="issueType ?? ''"
          :disabled="!editing.allowed || issueTypes === null"
          @update:model-value="pickIssueType"
        >
          <SelectTrigger
            :id="`${uid}-issue-type`"
            class="w-full overflow-hidden"
          >
            <SelectValue
              :placeholder="issueTypes === null ? 'Reading…' : 'An issue type'"
              class="min-w-0 truncate"
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem
              v-for="choice in issueTypes ?? []"
              :key="choice.id"
              :value="choice.id"
            >
              {{ choice.name }}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>

    <section
      v-if="orderedFields !== null"
      :aria-labelledby="`${uid}-fields`"
      class="grid gap-5"
    >
      <h3 :id="`${uid}-fields`" class="text-sm font-semibold">Fields</h3>
      <p
        v-if="orderedFields.length === 0"
        class="-mt-3 text-sm text-muted-foreground"
      >
        This issue type has no fields to fill.
      </p>
      <div
        v-for="field in orderedFields"
        :key="field.id"
        class="grid min-w-0 gap-1.5"
      >
        <div class="flex min-w-0 items-baseline gap-2">
          <Label
            :id="`${controlId(field)}-label`"
            :for="
              FIELD_CONTROLS[field.type].control === 'checks'
                ? undefined
                : controlId(field)
            "
            >{{ field.name }}</Label
          >
          <span v-if="field.required" class="text-xs text-faint">required</span>
          <code class="ml-auto truncate font-mono text-xs text-faint">{{
            field.id
          }}</code>
        </div>
        <p
          v-if="FIELD_CONTROLS[field.type].hint !== null"
          class="-mt-1 text-xs text-muted-foreground"
        >
          {{ FIELD_CONTROLS[field.type].hint }}
        </p>

        <Textarea
          v-if="FIELD_CONTROLS[field.type].control === 'textarea'"
          :id="controlId(field)"
          :model-value="valueOf(field.id)"
          :disabled="!editing.allowed"
          :aria-required="field.required"
          :aria-invalid="problemsOf(field).length > 0"
          class="min-h-40 font-mono text-xs leading-5"
          spellcheck="false"
          @update:model-value="(text) => setValue(field.id, String(text))"
        />
        <Select
          v-else-if="FIELD_CONTROLS[field.type].control === 'select'"
          :model-value="optionValue(field)"
          :disabled="!editing.allowed"
          @update:model-value="(value) => pickOption(field, value)"
        >
          <SelectTrigger
            :id="controlId(field)"
            class="w-full sm:w-72"
            :aria-invalid="problemsOf(field).length > 0"
          >
            <SelectValue class="min-w-0 truncate" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem :value="LEAVE_EMPTY">
              <span class="text-muted-foreground">Leave empty</span>
            </SelectItem>
            <SelectItem
              v-for="option in field.options"
              :key="option.id"
              :value="option.id"
            >
              {{ option.name }}
            </SelectItem>
          </SelectContent>
        </Select>
        <div
          v-else-if="FIELD_CONTROLS[field.type].control === 'checks'"
          role="group"
          :aria-labelledby="`${controlId(field)}-label`"
          class="flex flex-wrap gap-x-5 gap-y-2"
        >
          <p v-if="field.options.length === 0" class="text-sm text-faint">
            It has no options to pick.
          </p>
          <label
            v-for="option in field.options"
            :key="option.id"
            class="flex items-center gap-2 text-sm"
          >
            <Checkbox
              :model-value="listOf(valueOf(field.id)).includes(option.id)"
              :disabled="!editing.allowed"
              @update:model-value="
                (on) => toggleOption(field, option.id, on === true)
              "
            />
            {{ option.name }}
          </label>
        </div>
        <Input
          v-else
          :id="controlId(field)"
          :model-value="valueOf(field.id)"
          :disabled="!editing.allowed"
          :aria-required="field.required"
          :aria-invalid="problemsOf(field).length > 0"
          :class="field.type === 'raw' ? 'font-mono text-xs' : ''"
          spellcheck="false"
          autocomplete="off"
          @update:model-value="(text) => setValue(field.id, String(text))"
        />

        <p
          v-for="(message, at) in problemsOf(field)"
          :key="at"
          class="text-xs text-fail"
        >
          {{ message }}
        </p>
      </div>

      <div class="flex items-start gap-3">
        <Switch
          :id="`${uid}-screenshot`"
          :model-value="attachScreenshot"
          :disabled="!editing.allowed"
          class="mt-0.5"
          @update:model-value="(on) => (attachScreenshot = on)"
        />
        <div class="grid gap-0.5">
          <Label :for="`${uid}-screenshot`">Attach the screenshot</Label>
          <p class="text-xs text-muted-foreground">
            The failure's screenshot goes with the issue (whoever files it can
            leave it out). Nothing else of a run is ever attached.
          </p>
        </div>
      </div>
    </section>
    <div
      v-else-if="looking && project !== ''"
      class="grid gap-3"
      aria-label="Reading the fields"
    >
      <Skeleton class="h-8 w-full" />
      <Skeleton class="h-8 w-full" />
      <Skeleton class="h-32 w-full" />
    </div>

    <div class="grid gap-3 border-t pt-4">
      <NoteBanner v-if="saveError !== null" tone="fail" alert>{{
        saveError
      }}</NoteBanner>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p
          class="min-w-0 flex-1 basis-60 text-xs"
          :class="
            editing.allowed && blocking !== null && fields !== null
              ? 'text-fail'
              : 'text-muted-foreground'
          "
        >
          {{ editing.allowed ? blocking ?? stateWords : stateWords }}
        </p>
        <DisabledReason v-slot="{ describedBy }" :reason="saveReason">
          <Button
            size="sm"
            :disabled="saveReason !== null || saving || !unsaved"
            :aria-describedby="describedBy"
            @click="save()"
          >
            {{ saving ? "Saving…" : "Save" }}
          </Button>
        </DisabledReason>
      </div>
    </div>

    <TrackerPreview
      :kind="tracker.kind"
      :template="template"
      :saved="saved"
      :editing="editing"
      class="border-t pt-6"
    />
  </div>
</template>
