<script setup lang="ts">
import { computed } from "vue";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useSkillList } from "@/composables/useSkills";
import CopyButton from "./CopyButton.vue";

// The editor's help on an `agent` step (docs/console-help.md → Tests): the agent tests (skills) a
// step may name, the store's and the repo's (of the default environment's branch: the one the
// Tests page shows first), each with the step that names it; and that the agent's part may be
// written in the test instead. It loads when it is shown (the editor mounts it on asking).

const { list, error, reload } = useSkillList(null);

// One row a name: of a stored and a repo skill of one name, the one that runs (not shadowed). Left
// out: what a step refuses (one that creates data, one the console cannot run, a broken one).
const skills = computed(() => {
  const seen = new Set<string>();
  return (list.value?.skills ?? [])
    .filter(
      (skill) =>
        !skill.shadowed &&
        skill.safety !== "creates_data" &&
        skill.unavailable === null &&
        skill.problem === null
    )
    .filter((skill) => {
      if (seen.has(skill.name)) {
        return false;
      }
      seen.add(skill.name);
      return true;
    })
    .sort((left, right) => left.name.localeCompare(right.name));
});

const SKELETON_ROWS = 3;
</script>

<template>
  <div
    class="space-y-2 rounded-md bg-muted/50 px-3 py-2 text-xs ring-1 ring-border"
  >
    <p class="text-muted-foreground">
      A step names one by its name:
      <code class="font-mono text-foreground">- agent: &lt;name&gt;</code>. The
      agent's part can also be written in the test:
      <code class="font-mono text-foreground"
        >- agent: { do: …, fail_if: …, checks: … }</code
      >
      (docs/guide.md → Agent steps).
    </p>
    <div
      v-if="error !== null"
      class="flex flex-wrap items-center gap-2 text-fail"
      role="alert"
    >
      <span class="min-w-0 flex-1">{{ error }}</span>
      <Button size="xs" variant="outline" @click="reload()">Try again</Button>
    </div>
    <div v-else-if="list === null" aria-label="Reading the agent tests">
      <Skeleton
        v-for="index in SKELETON_ROWS"
        :key="index"
        class="my-1.5 h-3 w-2/3"
      />
    </div>
    <p v-else-if="skills.length === 0" class="text-muted-foreground">
      There is no agent test to name yet.
    </p>
    <ul
      v-else
      class="max-h-56 divide-y divide-border/60 overflow-y-auto"
      aria-label="Agent tests a step may name"
    >
      <li
        v-for="skill in skills"
        :key="skill.name"
        class="flex min-w-0 items-center gap-3 py-1"
      >
        <code class="shrink-0 font-mono">- agent: {{ skill.name }}</code>
        <span class="min-w-0 flex-1 truncate text-muted-foreground">{{
          skill.title ?? ""
        }}</span>
        <CopyButton
          :text="`- agent: ${skill.name}`"
          :label="`Copy the step that names ${skill.name}`"
        />
      </li>
    </ul>
  </div>
</template>
