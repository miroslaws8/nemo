<script setup lang="ts">
import { CircleHelpIcon } from "@lucide/vue";

// A small "?" that opens the Help page at the part that explains what it sits beside. `anchor` is
// a heading of docs/console-help.md (its id in lib/help.ts), `topic` says which one in words.

defineProps<{ anchor: string; topic: string }>();
</script>

<template>
  <RouterLink
    :to="{ name: 'help', hash: `#${anchor}` }"
    class="inline-grid size-5 shrink-0 place-items-center rounded-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
    :aria-label="`Help: ${topic}`"
    :title="`Help: ${topic}`"
  >
    <CircleHelpIcon class="size-3.5" aria-hidden="true" />
  </RouterLink>
</template>
