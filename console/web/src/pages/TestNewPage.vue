<script setup lang="ts">
import { BotIcon, ChevronRightIcon, FileCodeIcon } from "@lucide/vue";
import { useTitle } from "@vueuse/core";
import { computed, type Component } from "vue";
import PageBar from "@/components/PageBar.vue";
import { editTestPath, newAgentTestPath, testsPath } from "@/lib/paths";
import { mayEditSkills, mayEditTests } from "@/state/access";
import type { IPermission, ITestKind } from "@/types";

// Where a new test starts (docs/console-help.md → Tests): a YAML test (Playwright runs it; the
// YAML editor) or an agent test (Hermes follows it; its own page of starts). Each kind keeps its
// own store and its own rule of who may add one: an option this person may not take is greyed,
// with why. `kind` puts that option first.

const props = defineProps<{ kind: ITestKind | null }>();

useTitle("New test · Tests · Nemo");

const OPTIONS: {
  kind: ITestKind;
  label: string;
  about: string;
  icon: Component;
  to: string;
  permission: () => IPermission;
}[] = [
  {
    kind: "yaml",
    label: "YAML test",
    about:
      "Steps Playwright runs, written in YAML: from a scaffold, blank, or with AI.",
    icon: FileCodeIcon,
    to: editTestPath(null),
    permission: mayEditTests,
  },
  {
    kind: "agent",
    label: "Agent test",
    about:
      "A plan an AI agent follows in the browser, with screenshots and checks: described in words, from a template, a copy or a file.",
    icon: BotIcon,
    to: newAgentTestPath(),
    permission: mayEditSkills,
  },
];

const ROW =
  "flex w-full items-center gap-3 px-4 py-3 text-left text-sm outline-none transition-colors";
const ROW_LIVE =
  "hover:bg-muted focus-visible:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset";

const options = computed(() =>
  [...OPTIONS]
    .sort(
      (left, right) =>
        Number(right.kind === props.kind) - Number(left.kind === props.kind)
    )
    .map((option) => ({ ...option, allowed: option.permission() }))
);
</script>

<template>
  <PageBar :crumbs="[{ label: 'Tests', to: testsPath() }]">New test</PageBar>

  <div class="mx-auto w-full max-w-2xl px-6 py-10">
    <h2 class="mb-2 text-xs font-medium text-faint">What kind of test</h2>
    <div
      class="divide-y divide-border/60 overflow-hidden rounded-lg ring-1 ring-border"
    >
      <template v-for="option in options" :key="option.kind">
        <RouterLink
          v-if="option.allowed.allowed"
          :to="option.to"
          :class="[ROW, ROW_LIVE]"
        >
          <component
            :is="option.icon"
            class="size-4 shrink-0"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1">
            <span class="block font-medium">{{ option.label }}</span>
            <span class="block text-muted-foreground">{{ option.about }}</span>
          </span>
          <ChevronRightIcon
            class="size-4 shrink-0 text-faint"
            aria-hidden="true"
          />
        </RouterLink>
        <div v-else :class="[ROW, 'text-muted-foreground']">
          <component
            :is="option.icon"
            class="size-4 shrink-0"
            aria-hidden="true"
          />
          <span class="min-w-0 flex-1">
            <span class="block font-medium">{{ option.label }}</span>
            <span class="block">{{ option.about }}</span>
            <span class="mt-1 block text-xs">{{ option.allowed.reason }}</span>
          </span>
        </div>
      </template>
    </div>
  </div>
</template>
