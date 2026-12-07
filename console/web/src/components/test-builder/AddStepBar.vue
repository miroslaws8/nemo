<script setup lang="ts">
import type { IStepForm } from "@shared/types";
import { PlusIcon } from "@lucide/vue";
import { computed } from "vue";
import { Button } from "@/components/ui/button";

// The bar at the foot of the builder's steps, always in view: Add a step (the add menu; `/` opens
// it too) and the steps added most, one click each. A step goes after the selected one.

const QUICK: readonly { keyword: string; label: string }[] = [
  { keyword: "goto", label: "Go to" },
  { keyword: "click", label: "Click" },
  { keyword: "fill", label: "Type" },
  { keyword: "expect_visible", label: "Check shown" },
  { keyword: "ai_check", label: "AI check" },
];

const props = defineProps<{ forms: IStepForm[]; label: string }>();
const emit = defineEmits<{ menu: []; add: [form: IStepForm] }>();

const quick = computed(() =>
  QUICK.flatMap((item) => {
    const form = props.forms.find((each) => each.keyword === item.keyword);
    return form === undefined ? [] : [{ form, label: item.label }];
  })
);
</script>

<template>
  <div
    class="flex flex-wrap items-center gap-1.5"
    role="group"
    :aria-label="label"
    data-builder="palette"
  >
    <Button
      size="sm"
      class="mr-1"
      aria-keyshortcuts="/"
      data-builder="add-step"
      @click="emit('menu')"
    >
      <PlusIcon aria-hidden="true" />
      Add a step
      <kbd
        class="rounded border border-current/40 px-1 font-mono text-[11px] leading-4 opacity-80"
        aria-hidden="true"
        >/</kbd
      >
    </Button>
    <Button
      v-for="item in quick"
      :key="item.form.keyword"
      size="xs"
      variant="outline"
      class="rounded-full"
      :data-add="item.form.keyword"
      @click="emit('add', item.form)"
    >
      {{ item.label }}
    </Button>
  </div>
</template>
