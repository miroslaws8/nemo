<script setup lang="ts">
import { ref, watch } from "vue";
import { Textarea } from "@/components/ui/textarea";

// A part the builder has no form for (a template call, `each`, `setup`…): its YAML as written,
// applied when the field loses focus. The text goes back exactly as typed.

const props = defineProps<{ text: string; label: string }>();
const emit = defineEmits<{ apply: [text: string] }>();

const draft = ref(props.text);
watch(
  () => props.text,
  (text) => {
    draft.value = text;
  }
);

function commit(): void {
  if (draft.value !== props.text) {
    emit("apply", draft.value);
  }
}
</script>

<template>
  <Textarea
    :model-value="draft"
    class="min-h-10 font-mono text-xs"
    spellcheck="false"
    data-builder="raw"
    :aria-label="label"
    @update:model-value="draft = String($event)"
    @blur="commit"
  />
</template>
