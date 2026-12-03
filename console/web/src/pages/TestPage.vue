<script setup lang="ts">
import { useTitle } from "@vueuse/core";
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import NoteBanner from "@/components/NoteBanner.vue";
import PageBar from "@/components/PageBar.vue";
import { Button } from "@/components/ui/button";
import { deleteTest, promoteTest, useStoredTest } from "@/composables/useTests";
import { messageOf } from "@/lib/api";
import { editTestPath, testsPath } from "@/lib/paths";
import { mayEditTests, mayPromoteTests } from "@/state/access";
import { consoleConfig } from "@/state/config";
import type { ICrumb } from "@/types";

// A stored test (docs/console-help.md → Tests): its text, its versions (who, when), the one prod
// runs. A new version, promoting one to prod, and deleting it, each greyed with why when the role
// or the store does not allow it.

const props = defineProps<{ path: string }>();
const router = useRouter();
useTitle(computed(() => `${props.path} · Tests · Nemo`));

const { value: test, error, reload } = useStoredTest(() => props.path);
const editing = computed(() => mayEditTests());
const promoting = computed(() => mayPromoteTests());
const channels = computed(
  () => consoleConfig.value?.testStore.channels ?? false
);
const actionError = ref<string | null>(null);

const crumbs = computed((): ICrumb[] => [{ label: "Tests", to: testsPath() }]);

async function promote(version: number): Promise<void> {
  actionError.value = null;
  try {
    await promoteTest(props.path, version);
    await reload();
  } catch (failure) {
    actionError.value = messageOf(failure);
  }
}

async function remove(): Promise<void> {
  if (!window.confirm(`Delete ${props.path} and all its versions?`)) {
    return;
  }
  actionError.value = null;
  try {
    await deleteTest(props.path);
    await router.push(testsPath());
  } catch (failure) {
    actionError.value = messageOf(failure);
  }
}
</script>

<template>
  <PageBar :crumbs="crumbs">
    <span class="font-mono">{{ path }}</span>
    <template #actions>
      <Button v-if="editing.allowed" size="sm" as-child>
        <RouterLink :to="editTestPath(path)">New version</RouterLink>
      </Button>
      <Button
        v-if="test?.removable"
        size="sm"
        variant="outline"
        :disabled="!promoting.allowed"
        :title="promoting.reason ?? undefined"
        @click="remove"
      >
        Delete
      </Button>
    </template>
  </PageBar>

  <div class="mx-auto w-full max-w-4xl space-y-5 px-4 py-6">
    <NoteBanner v-if="error !== null" tone="fail">{{ error }}</NoteBanner>
    <NoteBanner v-if="actionError !== null" tone="fail">{{
      actionError
    }}</NoteBanner>

    <template v-if="test !== null">
      <section
        v-if="channels && test.versions.length > 0"
        aria-labelledby="versions"
      >
        <h2 id="versions" class="text-sm font-medium">Versions</h2>
        <ul class="mt-2 divide-y divide-border border-y border-border">
          <li
            v-for="version in [...test.versions].reverse()"
            :key="version.version"
            class="flex flex-wrap items-center gap-3 px-1 py-2 text-sm"
          >
            <span class="font-mono tabular-nums">v{{ version.version }}</span>
            <span class="flex-1 text-muted-foreground">
              {{ version.by ?? "someone" }} ·
              {{ new Date(version.at).toLocaleString() }}
            </span>
            <span
              v-if="test.prod?.version === version.version"
              class="text-xs text-pass"
            >
              prod runs this
            </span>
            <Button
              v-else
              size="sm"
              variant="outline"
              :disabled="!promoting.allowed"
              :title="promoting.reason ?? undefined"
              @click="promote(version.version)"
            >
              Promote to prod
            </Button>
          </li>
        </ul>
        <p class="mt-2 text-xs text-muted-foreground">
          Staging runs the newest version; prod only the one promoted.
        </p>
      </section>

      <section aria-labelledby="text">
        <h2 id="text" class="text-sm font-medium">
          The test<span v-if="test.version !== null">
            (v{{ test.version }})</span
          >
        </h2>
        <pre
          class="mt-2 overflow-x-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-xs"
          >{{ test.yaml }}</pre
        >
      </section>
    </template>
  </div>
</template>
