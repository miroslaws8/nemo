<script setup lang="ts">
import { TARGET_LOCATOR_KEYS, targetWords } from "@shared/step-catalog";
import type { ITarget } from "@shared/types";
import { computed, ref } from "vue";
import SkillChip from "@/components/SkillChip.vue";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

// The element a step points at: how to find it (button, text, label… as a select) and its value,
// the accessible name beside a role, and the words that say it back. A css locator is fragile.
// Changing the kind rewrites the target (`retarget`), a value is one field (`field`).

const props = defineProps<{
  args: Partial<ITarget>;
  // The keyword's path prefix is the step's: `field` carries the key inside the target.
  idPrefix: string;
}>();
const emit = defineEmits<{
  field: [key: string, value: string | undefined];
  retarget: [args: Record<string, unknown>];
}>();

const KIND_LABELS: Record<string, string> = {
  button: "Button",
  role: "Role",
  text: "Text",
  css: "CSS selector",
  placeholder: "Placeholder",
  label: "Label",
  testid: "Test id",
};

const nonce = ref(0);
const record = computed((): Record<string, unknown> => ({ ...props.args }));
const kind = computed(
  () =>
    TARGET_LOCATOR_KEYS.find((key) => key in record.value) ??
    TARGET_LOCATOR_KEYS[0]
);
const value = computed(() => String(record.value[kind.value] ?? ""));
const name = computed(() =>
  typeof record.value.name === "string" ? record.value.name : ""
);
const words = computed(() => targetWords(props.args));

function textOf(event: Event): string {
  return event.target instanceof HTMLInputElement ? event.target.value : "";
}

function commitValue(event: Event): void {
  const next = textOf(event);
  if (next.trim() === "") {
    nonce.value += 1;
    return;
  }
  emit("field", kind.value, next);
}

function commitName(event: Event): void {
  const next = textOf(event);
  emit("field", "name", next.trim() === "" ? undefined : next);
}

/** The target written with another locator kind: the value moves to it (a role's value is its
 * name's role, so the old value becomes the name), what is not a locator stays. */
function chooseKind(next: string): void {
  if (next === kind.value) {
    return;
  }
  const keepsName = next === "role";
  const rewritten: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(record.value)) {
    if (key === kind.value) {
      if (keepsName) {
        rewritten.role = "button";
        rewritten.name = value.value;
      } else {
        rewritten[next] =
          kind.value === "role" ? name.value || value.value : entry;
      }
    } else if (key !== "name" || keepsName) {
      rewritten[key] = entry;
    }
  }
  emit("retarget", rewritten);
}
</script>

<template>
  <div class="space-y-1.5" data-builder="target">
    <div class="flex flex-wrap items-center gap-2">
      <Select
        :model-value="kind"
        @update:model-value="chooseKind(String($event))"
      >
        <SelectTrigger
          size="sm"
          class="w-36"
          :aria-label="`How to find the element (${idPrefix})`"
          data-field="locator-kind"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem
            v-for="key in TARGET_LOCATOR_KEYS"
            :key="key"
            :value="key"
          >
            {{ KIND_LABELS[key] ?? key }}
          </SelectItem>
        </SelectContent>
      </Select>
      <Input
        :key="`value:${value}:${nonce}`"
        :model-value="value"
        class="min-w-40 flex-1"
        :aria-label="`${KIND_LABELS[kind] ?? kind} of the element`"
        :data-field="kind"
        @change="commitValue"
      />
      <SkillChip
        v-if="kind === 'css'"
        tone="flaky"
        label="fragile"
        title="A css selector breaks when the page's markup changes: prefer a button, label or text."
      />
    </div>
    <div v-if="kind === 'role'" class="flex items-center gap-2">
      <Label :for="`${idPrefix}-name`" class="text-xs text-muted-foreground"
        >Accessible name</Label
      >
      <Input
        :id="`${idPrefix}-name`"
        :key="`name:${name}`"
        :model-value="name"
        class="flex-1"
        data-field="name"
        @change="commitName"
      />
    </div>
    <p class="text-xs text-muted-foreground" data-builder="target-words">
      {{ words }}
    </p>
  </div>
</template>
