<script setup lang="ts">
import { groupForms, STEP_INFO, stepTone } from "@shared/step-catalog";
import type { IStepForm } from "@shared/types";
import { computed } from "vue";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { STEP_TONE_CLASSES, stepIcon } from "@/lib/step-icons";

// The builder's add menu (Add a step, `/`, "+ step here"): every step the catalog has, by what it
// is for (step-catalog.ts STEP_GROUPS; a step of the engine no group names is under More), each
// with its name, a sentence of what it does and a line of YAML. Typing filters on all three;
// arrows and Enter pick. `add` carries the form; the builder writes it.

const props = defineProps<{ forms: IStepForm[] }>();
const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ add: [form: IStepForm] }>();

const groups = computed(() => groupForms(props.forms));

function pick(form: IStepForm): void {
  open.value = false;
  emit("add", form);
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent
      class="top-[12vh] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl"
      :show-close-button="false"
      data-builder="add-menu"
    >
      <DialogTitle class="sr-only">Add a step</DialogTitle>
      <DialogDescription class="sr-only"
        >Search the steps by name or what they do; Enter adds the highlighted
        one.</DialogDescription
      >
      <Command>
        <CommandInput
          placeholder="Search steps: click, check, AI…"
          aria-label="Search steps"
          data-field="step-search"
        />
        <CommandList class="max-h-[min(64vh,34rem)]">
          <CommandEmpty class="text-muted-foreground"
            >No step matches. Try “click”, “check” or “AI”.</CommandEmpty
          >
          <CommandGroup
            v-for="group in groups"
            :key="group.name"
            :heading="group.name"
          >
            <CommandItem
              v-for="form in group.forms"
              :key="form.keyword"
              :value="form.keyword"
              class="items-start gap-3 py-2"
              :data-add="form.keyword"
              @select="pick(form)"
            >
              <span
                class="mt-0.5 grid size-5 shrink-0 place-items-center rounded bg-muted"
                aria-hidden="true"
              >
                <component
                  :is="stepIcon(form.keyword)"
                  class="size-3.5"
                  :class="STEP_TONE_CLASSES[stepTone(form.keyword)]"
                />
              </span>
              <span class="min-w-0 space-y-0.5">
                <span class="block font-medium">{{
                  STEP_INFO[form.keyword]?.title ?? form.keyword
                }}</span>
                <span
                  v-if="STEP_INFO[form.keyword] !== undefined"
                  class="block text-xs text-muted-foreground"
                  >{{ STEP_INFO[form.keyword]?.about }}</span
                >
                <span
                  class="block truncate font-mono text-[11px] text-muted-foreground"
                  >{{ STEP_INFO[form.keyword]?.example ?? form.keyword }}</span
                >
              </span>
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
    </DialogContent>
  </Dialog>
</template>
