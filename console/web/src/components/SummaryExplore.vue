<script setup lang="ts">
import StatusGlyph from "./StatusGlyph.vue";

// The tests whose explore steps left something for a person to look at (warnings and findings
// left for AI review): critical ones already fail their test and show under What failed.

defineProps<{
  tests: { testId: string; title: string; count: number }[];
}>();

const emit = defineEmits<{ open: [testId: string] }>();
</script>

<template>
  <section v-if="tests.length > 0" aria-labelledby="summary-explore">
    <h3 id="summary-explore" class="text-sm font-medium">
      To look at from exploring
    </h3>
    <ul class="mt-2 divide-y divide-border border-y border-border">
      <li v-for="test in tests" :key="test.testId">
        <button
          type="button"
          class="flex w-full items-center gap-2 px-1 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
          @click="emit('open', test.testId)"
        >
          <StatusGlyph glyph="bang" tone="flaky" class="size-3.5 shrink-0" />
          <span class="flex-1 truncate">{{ test.title }}</span>
          <span class="shrink-0 text-xs text-muted-foreground tabular-nums"
            >{{ test.count }} finding{{ test.count === 1 ? "" : "s" }}</span
          >
        </button>
      </li>
    </ul>
  </section>
</template>
