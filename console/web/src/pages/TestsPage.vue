<script setup lang="ts">
import { PlusIcon } from "@lucide/vue";
import { useTitle } from "@vueuse/core";
import { computed } from "vue";
import { useRouter } from "vue-router";
import NoteBanner from "@/components/NoteBanner.vue";
import PageBar from "@/components/PageBar.vue";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useTestList } from "@/composables/useTests";
import { editTestPath, testPath, testsPath } from "@/lib/paths";
import { mayEditTests } from "@/state/access";
import { consoleConfig } from "@/state/config";

// The tests of an environment (docs/console-help.md → Tests): its branch's own (read-only: they
// change in git) and the console's stored ones, which a person writes here. A stored test with the
// path of a branch's file replaces it in runs (shadowed).

const props = defineProps<{ env: string | null }>();
const router = useRouter();
useTitle("Tests · Nemo");

const environments = computed(
  () =>
    consoleConfig.value?.environments.map((environment) => environment.name) ??
    []
);
const shownEnv = computed(
  () =>
    props.env ??
    consoleConfig.value?.defaultEnvironment ??
    environments.value[0] ??
    null
);
const { value: list, loading, error } = useTestList(shownEnv);
const writing = computed(() => mayEditTests());
const shadowed = computed(() => new Set(list.value?.shadowed ?? []));

function pickEnv(value: unknown): void {
  if (typeof value === "string") {
    void router.replace(testsPath(value));
  }
}
</script>

<template>
  <PageBar>
    Tests
    <template #actions>
      <Select
        :model-value="shownEnv ?? undefined"
        @update:model-value="pickEnv"
      >
        <SelectTrigger size="sm" class="w-40" aria-label="Environment">
          <SelectValue placeholder="An environment" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem v-for="name in environments" :key="name" :value="name">
            {{ name }}
          </SelectItem>
        </SelectContent>
      </Select>
      <Button v-if="writing.allowed" size="sm" as-child>
        <RouterLink :to="editTestPath(null)">
          <PlusIcon aria-hidden="true" />
          New test
        </RouterLink>
      </Button>
    </template>
  </PageBar>

  <div class="mx-auto w-full max-w-4xl space-y-6 px-4 py-6">
    <NoteBanner v-if="error !== null" tone="fail">{{ error }}</NoteBanner>
    <p v-if="loading && list === null" class="text-sm text-muted-foreground">
      Reading the tests…
    </p>

    <section v-if="list !== null" aria-labelledby="stored-tests">
      <h2 id="stored-tests" class="text-sm font-medium">
        Written in the console
      </h2>
      <p
        v-if="list.stored.length === 0"
        class="mt-2 text-sm text-muted-foreground"
      >
        None yet. <span v-if="writing.allowed">New test writes one.</span>
      </p>
      <ul v-else class="mt-2 divide-y divide-border border-y border-border">
        <li v-for="test in list.stored" :key="test.path">
          <RouterLink
            :to="testPath(test.path)"
            class="flex items-center gap-3 px-1 py-2 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <span class="flex-1 truncate font-mono">{{ test.path }}</span>
            <span v-if="shadowed.has(test.path)" class="text-xs text-flaky">
              replaces the branch's file
            </span>
            <span class="shrink-0 text-xs text-muted-foreground tabular-nums">
              <template v-if="test.version !== null"
                >v{{ test.version }}</template
              >
              <template v-if="test.prod !== null">
                · prod v{{ test.prod.version }}</template
              >
            </span>
          </RouterLink>
        </li>
      </ul>
    </section>

    <section v-if="list !== null" aria-labelledby="repo-tests">
      <h2 id="repo-tests" class="text-sm font-medium">In the branch (git)</h2>
      <ul class="mt-2 divide-y divide-border border-y border-border">
        <li
          v-for="file in list.repo"
          :key="file"
          class="flex items-center gap-3 px-1 py-2 text-sm"
          :class="
            shadowed.has(file) ? 'text-muted-foreground line-through' : ''
          "
        >
          <span class="flex-1 truncate font-mono">{{ file }}</span>
        </li>
      </ul>
    </section>
  </div>
</template>
