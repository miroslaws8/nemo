<script setup lang="ts">
import { PlusIcon } from "@lucide/vue";
import { useTitle } from "@vueuse/core";
import { computed } from "vue";
import { useRouter } from "vue-router";
import DisabledReason from "@/components/DisabledReason.vue";
import PageBar from "@/components/PageBar.vue";
import SkillChip from "@/components/SkillChip.vue";
import SkillRow from "@/components/SkillRow.vue";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useClock } from "@/composables/useClock";
import { useSkillList } from "@/composables/useSkills";
import { useTestList } from "@/composables/useTests";
import { newTestPath, testPath, testsPath } from "@/lib/paths";
import { sourceWords, STORE_WORDS } from "@/lib/skills";
import { TONE_CLASSES } from "@/lib/status";
import { AI_BADGE, TEST_ROW_COLUMNS, testListGroups } from "@/lib/test-list";
import { mayEditSkills, mayEditTests, mayStartRuns } from "@/state/access";
import { openNewRun } from "@/state/dialogs";
import { consoleConfig, environmentNamed } from "@/state/config";
import type { IPermission, ITestKind } from "@/types";

// The tests of an environment in one list (docs/console-help.md → Tests): YAML tests (Playwright
// runs them) and agent tests (skills: Hermes follows them), each with an AI badge when an AI agent
// looks at the page in it. Each comes from the branch (read-only: they change in git) and from the
// console's store, where a person writes them; `kind` shows one kind only. A stored YAML test with
// the path of a branch's file replaces it in runs; of two agent tests of one name, the row says
// which runs. `branch` (the old Skills page's ref) picks the branch of the agent tests; by default
// it is the environment's. New test opens the editor; with the agent tests shown, the agent test
// pages (/tests/new?kind=agent). A branch's YAML test opens New run with its file picked.

const props = defineProps<{
  env: string | null;
  kind: ITestKind | null;
  branch: string | null;
}>();
const router = useRouter();
const now = useClock();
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

// The branch of the agent tests: the one asked for, else the environment's on a console that
// tests branches (null: the default environment's, or the working tree).
const agentBranch = computed((): string | null => {
  if (props.branch !== null) {
    return props.branch;
  }
  const config = consoleConfig.value;
  if (
    config === null ||
    config.testsFrom !== "git" ||
    shownEnv.value === null
  ) {
    return null;
  }
  const branch = environmentNamed(shownEnv.value)?.branch ?? null;
  const defaultBranch =
    environmentNamed(config.defaultEnvironment)?.branch ?? null;
  return branch === defaultBranch ? null : branch;
});

// Each list loads on its own: one that fails leaves the other shown.
const {
  value: yamlList,
  loading: yamlLoading,
  error: yamlError,
  reload: reloadYaml,
} = useTestList(shownEnv);
const {
  list: agentList,
  loading: agentLoading,
  error: agentError,
  reload: reloadAgent,
} = useSkillList(agentBranch);

const loading = computed(() => yamlLoading.value || agentLoading.value);
const groups = computed(() =>
  testListGroups(
    yamlList.value,
    agentList.value,
    props.kind,
    agentList.value === null ? null : sourceWords(agentList.value.source)
  )
);
// The lists the page shows that failed, each with its Try again.
const failures = computed(() =>
  [
    {
      key: "yaml",
      error: props.kind === "agent" ? null : yamlError.value,
      retry: reloadYaml,
    },
    {
      key: "agent",
      error: props.kind === "yaml" ? null : agentError.value,
      retry: reloadAgent,
    },
  ].filter((failure) => failure.error !== null)
);
// Nothing to show yet: a list the page shows has neither answered nor failed.
const reading = computed(
  () =>
    (props.kind !== "agent" &&
      yamlList.value === null &&
      yamlError.value === null) ||
    (props.kind !== "yaml" &&
      agentList.value === null &&
      agentError.value === null)
);

const testStore = computed(
  () =>
    consoleConfig.value?.testStore ?? {
      kind: "working-tree" as const,
      channels: false,
    }
);
const storeWords = computed(() => STORE_WORDS[testStore.value.kind]);

// New test: the YAML editor; with only the agent tests shown, a new agent test (its own pages,
// its own rule of who may add one).
const writing = computed(
  (): IPermission => (props.kind === "agent" ? mayEditSkills() : mayEditTests())
);
const newLabel = computed(() =>
  props.kind === "agent" ? "New agent test" : "New test"
);

const KIND_FILTERS: { value: "all" | ITestKind; label: string }[] = [
  { value: "all", label: "All" },
  { value: "yaml", label: "YAML" },
  { value: "agent", label: "Agent" },
];
const SKELETON_ROWS = 6;

// A branch's YAML test runs from New run, on the environment shown, with its file picked.
const starting = computed(() => mayStartRuns());

function runFile(path: string): void {
  openNewRun(shownEnv.value, { kind: "tests", path });
}

function pickEnv(value: unknown): void {
  if (typeof value === "string") {
    void router.replace(testsPath({ env: value, kind: props.kind }));
  }
}

function pickKind(value: unknown): void {
  // A second click on the kind shown clears it: both kinds again.
  const kind = value === "yaml" || value === "agent" ? value : null;
  void router.replace(testsPath({ env: props.env, kind, ref: props.branch }));
}
</script>

<template>
  <PageBar>
    Tests
    <template #actions>
      <ToggleGroup
        type="single"
        size="sm"
        :spacing="0.5"
        :model-value="kind ?? 'all'"
        aria-label="Kind of test"
        @update:model-value="pickKind"
      >
        <ToggleGroupItem
          v-for="filter in KIND_FILTERS"
          :key="filter.value"
          :value="filter.value"
          class="h-7 px-2 text-xs max-sm:px-1.5 data-[state=on]:bg-muted data-[state=on]:text-foreground data-[state=off]:text-muted-foreground"
        >
          {{ filter.label }}
        </ToggleGroupItem>
      </ToggleGroup>
      <Select
        :model-value="shownEnv ?? undefined"
        @update:model-value="pickEnv"
      >
        <SelectTrigger
          size="sm"
          class="w-40 max-sm:w-24"
          aria-label="Environment"
        >
          <SelectValue placeholder="An environment" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem v-for="name in environments" :key="name" :value="name">
            {{ name }}
          </SelectItem>
        </SelectContent>
      </Select>
      <DisabledReason
        v-slot="{ describedBy }"
        :reason="writing.allowed ? null : writing.reason"
      >
        <Button v-if="writing.allowed" size="sm" as-child>
          <RouterLink :to="newTestPath(kind)">
            <PlusIcon aria-hidden="true" />
            <span class="max-sm:sr-only">{{ newLabel }}</span>
          </RouterLink>
        </Button>
        <Button v-else size="sm" disabled :aria-describedby="describedBy">
          <PlusIcon aria-hidden="true" />
          <span class="max-sm:sr-only">{{ newLabel }}</span>
        </Button>
      </DisabledReason>
    </template>
  </PageBar>

  <div
    v-for="failure in failures"
    :key="failure.key"
    class="flex min-h-[38px] flex-wrap items-center gap-x-3 gap-y-1 border-b border-border/60 px-4 py-1.5 text-sm"
    :class="TONE_CLASSES.fail.soft"
    role="alert"
  >
    <p class="min-w-0 flex-1" :class="TONE_CLASSES.fail.text">
      {{ failure.error }}
    </p>
    <Button size="sm" variant="outline" @click="failure.retry()"
      >Try again</Button
    >
  </div>

  <div v-if="reading" aria-label="Reading the tests">
    <div
      v-for="index in SKELETON_ROWS"
      :key="index"
      class="flex h-[38px] items-center gap-3 border-b border-border/60 px-4"
      aria-hidden="true"
    >
      <Skeleton class="size-1.5 rounded-full" />
      <Skeleton class="h-3 w-1/4" />
      <Skeleton class="h-3 w-2/5 max-md:hidden" />
      <Skeleton class="ml-auto h-3 w-20" />
    </div>
  </div>

  <p
    v-else-if="groups.length === 0 && failures.length === 0"
    class="py-16 text-center text-sm text-faint"
  >
    No tests here.
  </p>

  <div v-else :aria-busy="loading">
    <section v-for="group in groups" :key="group.key">
      <h2
        class="sticky top-11 z-2 flex h-8 items-center gap-2 border-b bg-paper px-4 text-sm font-medium"
      >
        <span class="truncate">
          {{ group.title }}
          <span v-if="group.detail !== null" class="font-normal text-faint"
            >· {{ group.detail }}</span
          >
        </span>
        <span class="font-normal text-faint tabular-nums">{{
          group.rows.length
        }}</span>
      </h2>
      <template v-for="row in group.rows" :key="row.key">
        <SkillRow
          v-if="row.kind === 'agent'"
          :skill="row.skill"
          :branch="branch"
          :now="now"
        />
        <!-- A YAML test, on the same grid: its path (and the AI badge) · where it comes from. -->
        <div
          v-else
          class="relative grid h-[38px] items-center gap-3 border-b border-border/60 px-4 text-sm transition-colors hover:bg-muted has-[a:focus-visible]:bg-muted"
          :class="TEST_ROW_COLUMNS"
        >
          <span
            class="size-1.5 rounded-full"
            :class="TONE_CLASSES.idle.bar"
            aria-hidden="true"
          />
          <span class="flex min-w-0 items-center gap-2">
            <RouterLink
              v-if="row.stored !== null"
              :to="testPath(row.path)"
              class="truncate font-mono text-xs font-medium outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-ring/50 focus-visible:after:ring-inset"
              :title="row.path"
              >{{ row.path }}</RouterLink
            >
            <!-- A branch's file opens New run with it picked (one replaced by a stored test does not:
                 the stored one runs instead). -->
            <button
              v-else-if="!row.shadowed && starting.allowed"
              type="button"
              class="truncate text-left font-mono text-xs font-medium outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-ring/50 focus-visible:after:ring-inset"
              :title="`Run ${row.path}`"
              @click="runFile(row.path)"
            >
              {{ row.path }}
            </button>
            <span
              v-else
              class="truncate font-mono text-xs"
              :class="row.shadowed ? 'text-muted-foreground line-through' : ''"
              :title="row.path"
              >{{ row.path }}</span
            >
            <SkillChip
              v-if="row.agent"
              tone="idle"
              :label="AI_BADGE.yaml.label"
              :title="AI_BADGE.yaml.title"
              class="relative z-1 shrink-0"
            />
          </span>
          <span class="max-lg:hidden" />
          <span class="max-md:hidden" />
          <span
            class="relative z-1 flex h-5 min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-4 overflow-hidden text-xs whitespace-nowrap max-sm:hidden"
          >
            <template v-if="row.stored !== null">
              <SkillChip
                tone="run"
                :label="
                  row.stored.version === null
                    ? storeWords.chip
                    : `${storeWords.chip} v${row.stored.version}`
                "
                :title="
                  row.replaces
                    ? `${storeWords.origin}: it replaces the branch's file of its path in runs`
                    : `${storeWords.origin}, not in the repo`
                "
              />
              <SkillChip
                v-if="testStore.channels"
                :tone="row.stored.prod === null ? 'idle' : 'pass'"
                :label="
                  row.stored.prod === null
                    ? 'Not on prod yet'
                    : `Prod v${row.stored.prod.version}`
                "
                :title="
                  row.stored.prod === null
                    ? 'No version is promoted to prod: prod does not run it'
                    : `Prod runs v${row.stored.prod.version}; staging and local the newest`
                "
              />
            </template>
            <template v-else>
              <SkillChip
                tone="idle"
                label="Repo"
                title="From the repo, on this branch"
              />
              <SkillChip
                v-if="row.shadowed"
                tone="idle"
                label="Replaced"
                title="A test written in the console with its path runs instead"
              />
            </template>
          </span>
          <span />
        </div>
      </template>
    </section>
  </div>
</template>
