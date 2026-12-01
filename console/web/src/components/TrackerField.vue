<script setup lang="ts">
import type { ITrackerFieldType } from "@shared/types";
import { computed, useId } from "vue";
import type { ITrackerField } from "@/types";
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
import { Textarea } from "./ui/textarea";

// One field of a tracker's issue type, filled by its type: its name, whether it is required, its
// id, what to know about its text, the control, and what is wrong with it. The Trackers page fills
// it with the format's text (placeholders and all); an issue's draft with the text for one issue.

const props = defineProps<{
  field: ITrackerField;
  disabled?: boolean;
  // What is wrong with its text, one line each (marked under it, in fail tone).
  problems?: string[];
}>();

const text = defineModel<string>({ required: true });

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

const controlId = useId();
const look = computed(() => FIELD_CONTROLS[props.field.type]);
const problems = computed(() => props.problems ?? []);
const invalid = computed(() => problems.value.length > 0);

function listOf(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

function pickOption(value: unknown): void {
  if (typeof value === "string") {
    text.value = value === LEAVE_EMPTY ? "" : value;
  }
}

const optionValue = computed(() => {
  const picked = text.value.trim();
  return picked === "" ? LEAVE_EMPTY : picked;
});

// The picked options in the field's own order.
function toggleOption(optionId: string, on: boolean): void {
  const picked = new Set(listOf(text.value));
  if (on) {
    picked.add(optionId);
  } else {
    picked.delete(optionId);
  }
  text.value = props.field.options
    .filter((option) => picked.has(option.id))
    .map((option) => option.id)
    .join(", ");
}
</script>

<template>
  <div class="grid min-w-0 gap-1.5">
    <div class="flex min-w-0 items-baseline gap-2">
      <Label
        :id="`${controlId}-label`"
        :for="look.control === 'checks' ? undefined : controlId"
        >{{ field.name }}</Label
      >
      <span v-if="field.required" class="text-xs text-faint">required</span>
      <code class="ml-auto truncate font-mono text-xs text-faint">{{
        field.id
      }}</code>
    </div>
    <p v-if="look.hint !== null" class="-mt-1 text-xs text-muted-foreground">
      {{ look.hint }}
    </p>

    <Textarea
      v-if="look.control === 'textarea'"
      :id="controlId"
      :model-value="text"
      :disabled="disabled"
      :aria-required="field.required"
      :aria-invalid="invalid"
      class="min-h-40 font-mono text-xs leading-5"
      spellcheck="false"
      @update:model-value="(value) => (text = String(value))"
    />
    <Select
      v-else-if="look.control === 'select'"
      :model-value="optionValue"
      :disabled="disabled"
      @update:model-value="pickOption"
    >
      <SelectTrigger
        :id="controlId"
        class="w-full sm:w-72"
        :aria-invalid="invalid"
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
      v-else-if="look.control === 'checks'"
      role="group"
      :aria-labelledby="`${controlId}-label`"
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
          :model-value="listOf(text).includes(option.id)"
          :disabled="disabled"
          @update:model-value="(on) => toggleOption(option.id, on === true)"
        />
        {{ option.name }}
      </label>
    </div>
    <Input
      v-else
      :id="controlId"
      :model-value="text"
      :disabled="disabled"
      :aria-required="field.required"
      :aria-invalid="invalid"
      :class="field.type === 'raw' ? 'font-mono text-xs' : ''"
      spellcheck="false"
      autocomplete="off"
      @update:model-value="(value) => (text = String(value))"
    />

    <p v-for="(message, at) in problems" :key="at" class="text-xs text-fail">
      {{ message }}
    </p>
  </div>
</template>
