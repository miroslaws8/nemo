<script setup lang="ts">
import type { IStepForm } from "@shared/types";
import { Button } from "@/components/ui/button";
import { stepIcon } from "@/lib/step-icons";

// The steps a person can add: one button per keyword of the catalog (its first form), in the
// catalog's order. `add` carries the form; the builder writes its placeholder step.

defineProps<{ forms: IStepForm[]; label: string }>();
const emit = defineEmits<{ add: [form: IStepForm] }>();
</script>

<template>
  <div
    class="space-y-2"
    role="group"
    :aria-label="label"
    data-builder="palette"
  >
    <p class="text-sm text-muted-foreground">{{ label }}</p>
    <div class="flex flex-wrap gap-1.5">
      <Button
        v-for="form in forms"
        :key="form.keyword"
        size="sm"
        variant="outline"
        :data-add="form.keyword"
        @click="emit('add', form)"
      >
        <component :is="stepIcon(form.keyword)" aria-hidden="true" />
        {{ form.title }}
      </Button>
      <slot />
    </div>
  </div>
</template>
