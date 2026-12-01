<script setup lang="ts">
import { PLACEHOLDER_HELP, PLACEHOLDERS } from "@shared/issue-placeholders";
import type { IPlaceholder } from "@shared/issue-placeholders";

// Beside the issue format: every ${…} a field may hold, with what each issue fills in for it.

function written(name: IPlaceholder): string {
  return `\${${name}}`;
}
</script>

<template>
  <section aria-labelledby="placeholder-help" class="space-y-3">
    <h2 id="placeholder-help" class="text-sm font-semibold">Placeholders</h2>
    <p class="text-xs text-muted-foreground">
      Write them in any field: each issue fills them in from its failure. One
      that does not apply to the failure (an agent's for a test, a test's for an
      agent) is left empty.
    </p>
    <dl class="grid gap-2.5 text-xs">
      <div v-for="name in PLACEHOLDERS" :key="name">
        <dt>
          <code class="font-mono text-foreground">{{ written(name) }}</code>
        </dt>
        <dd class="text-muted-foreground">{{ PLACEHOLDER_HELP[name] }}</dd>
      </div>
    </dl>
  </section>
</template>
