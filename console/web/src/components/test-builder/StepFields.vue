<script setup lang="ts">
import { STEP_INFO } from "@shared/step-catalog";
import type { IStepField, IStepForm } from "@shared/types";
import { ref, useId } from "vue";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { asFields, asTarget } from "@/lib/step-blocks";
import TargetField from "./TargetField.vue";

// The fields of one step's form (the catalog's IStepForm): the element it points at, then one
// control per field by its kind. A value applies when the control is left (not per keystroke):
// `field` carries the step's dotted path (`fill.value`, `goto`), `undefined` removes the key.
// An empty required field puts its old value back.

const props = defineProps<{ form: IStepForm; args: unknown }>();
const emit = defineEmits<{
  field: [path: string, value: unknown];
  retarget: [args: Record<string, unknown>];
}>();

const UNSET = "__unset";
const prefix = useId();
const nonce = ref(0);

function pathOf(field: IStepField): string {
  return props.form.shape === "scalar"
    ? props.form.keyword
    : `${props.form.keyword}.${field.key}`;
}

function currentOf(field: IStepField): unknown {
  return props.form.shape === "scalar"
    ? props.args
    : asFields(props.args)[field.key];
}

function textOf(value: unknown): string {
  return value === undefined || value === null ? "" : String(value);
}

function linesOf(value: unknown): string {
  return Array.isArray(value) ? value.map(String).join("\n") : textOf(value);
}

function inputText(event: Event): string {
  return event.target instanceof HTMLInputElement ||
    event.target instanceof HTMLTextAreaElement
    ? event.target.value
    : "";
}

function revert(): void {
  nonce.value += 1;
}

function commitText(field: IStepField, raw: string): void {
  if (raw.trim() === "") {
    if (field.required) {
      revert();
      return;
    }
    emit("field", pathOf(field), undefined);
    return;
  }
  const old = currentOf(field);
  emit(
    "field",
    pathOf(field),
    typeof old === "number" && Number.isFinite(Number(raw)) ? Number(raw) : raw
  );
}

function commitNumber(field: IStepField, raw: string): void {
  if (raw.trim() === "") {
    if (field.required) {
      revert();
      return;
    }
    emit("field", pathOf(field), undefined);
    return;
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    revert();
    return;
  }
  emit("field", pathOf(field), value);
}

function commitLines(field: IStepField, raw: string): void {
  const lines = raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (lines.length === 0) {
    if (field.required) {
      revert();
      return;
    }
    emit("field", pathOf(field), undefined);
    return;
  }
  const old = currentOf(field);
  emit(
    "field",
    pathOf(field),
    lines.length === 1 && typeof old === "string" ? lines[0] : lines
  );
}

function commitChoice(field: IStepField, picked: string): void {
  emit("field", pathOf(field), picked === UNSET ? undefined : picked);
}

function commitBoolean(field: IStepField, picked: string): void {
  emit(
    "field",
    pathOf(field),
    picked === UNSET ? undefined : picked === "true"
  );
}

function pickedOf(field: IStepField): string {
  const value = currentOf(field);
  return value === undefined ? UNSET : String(value);
}

function labelOf(field: IStepField): string {
  return field.key === "value" && props.form.shape === "scalar"
    ? STEP_INFO[props.form.keyword]?.field ?? props.form.title
    : field.key.replace(/_/g, " ");
}
</script>

<template>
  <div class="space-y-3" data-builder="fields">
    <TargetField
      v-if="form.target && asTarget(args) !== null"
      :args="asTarget(args) ?? {}"
      :id-prefix="`${prefix}-target`"
      @field="(key, value) => emit('field', `${form.keyword}.${key}`, value)"
      @retarget="(next) => emit('retarget', next)"
    />
    <p v-if="form.shape === 'flag'" class="text-xs text-muted-foreground">
      Nothing to fill in.
    </p>
    <div v-for="field in form.fields" :key="field.key" class="space-y-1">
      <Label
        :for="`${prefix}-${field.key}`"
        class="text-xs text-muted-foreground"
        >{{ labelOf(field) }}
        <span v-if="!field.required" class="text-faint">(optional)</span></Label
      >
      <Textarea
        v-if="field.kind === 'texts'"
        :id="`${prefix}-${field.key}`"
        :key="`${field.key}:${linesOf(currentOf(field))}:${nonce}`"
        :model-value="linesOf(currentOf(field))"
        class="min-h-10 text-sm"
        :data-field="pathOf(field)"
        :title="field.description ?? undefined"
        @change="commitLines(field, inputText($event))"
      />
      <Select
        v-else-if="field.kind === 'choice'"
        :model-value="pickedOf(field)"
        @update:model-value="commitChoice(field, String($event))"
      >
        <SelectTrigger
          :id="`${prefix}-${field.key}`"
          size="sm"
          class="w-56"
          :data-field="pathOf(field)"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem v-if="!field.required" :value="UNSET">not set</SelectItem>
          <SelectItem
            v-for="choice in field.choices"
            :key="choice"
            :value="choice"
            >{{ choice.replace(/_/g, " ") }}</SelectItem
          >
        </SelectContent>
      </Select>
      <Select
        v-else-if="field.kind === 'boolean'"
        :model-value="pickedOf(field)"
        @update:model-value="commitBoolean(field, String($event))"
      >
        <SelectTrigger
          :id="`${prefix}-${field.key}`"
          size="sm"
          class="w-40"
          :data-field="pathOf(field)"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem :value="UNSET">not set</SelectItem>
          <SelectItem value="true">yes</SelectItem>
          <SelectItem value="false">no</SelectItem>
        </SelectContent>
      </Select>
      <Input
        v-else-if="field.kind === 'number'"
        :id="`${prefix}-${field.key}`"
        :key="`${field.key}:${textOf(currentOf(field))}:${nonce}`"
        :model-value="textOf(currentOf(field))"
        class="w-40"
        inputmode="decimal"
        :data-field="pathOf(field)"
        @change="commitNumber(field, inputText($event))"
      />
      <Input
        v-else
        :id="`${prefix}-${field.key}`"
        :key="`${field.key}:${textOf(currentOf(field))}:${nonce}`"
        :model-value="textOf(currentOf(field))"
        :data-field="pathOf(field)"
        :title="field.description ?? undefined"
        @change="commitText(field, inputText($event))"
      />
    </div>
  </div>
</template>
