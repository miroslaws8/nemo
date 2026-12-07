<script setup lang="ts">
import { testListSchema } from "@shared/api";
import { canAddFirstTest } from "@shared/test-blocks";
import type { ITestProblem } from "@shared/types";
import { ChevronRightIcon, SparklesIcon } from "@lucide/vue";
import { useDebounceFn, useTitle } from "@vueuse/core";
import { computed, ref, useId, watch } from "vue";
import { onBeforeRouteLeave, useRouter } from "vue-router";
import AgentStepSkills from "@/components/AgentStepSkills.vue";
import AuthorTestPanel from "@/components/AuthorTestPanel.vue";
import NoteBanner from "@/components/NoteBanner.vue";
import PageBar from "@/components/PageBar.vue";
import PermissionNote from "@/components/PermissionNote.vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import TestBuilder from "@/components/test-builder/TestBuilder.vue";
import {
  checkTest,
  saveTest,
  useScaffolds,
  useStoredTest,
} from "@/composables/useTests";
import { useTestBuilder } from "@/composables/useTestBuilder";
import { getJson, messageOf } from "@/lib/api";
import { suiteOf, testPath as storedTestPath, testsPath } from "@/lib/paths";
import { mayEditTests } from "@/state/access";
import { openNewRun, testStart } from "@/state/dialogs";
import type { ICrumb } from "@/types";

// Writing a test in the console's store (docs/console-help.md → Tests): a new one (New test opens
// it: from a scaffold or blank), or a new version of a stored one. The console checks the YAML at
// every pause (its problems by line); Save adds it, or a version of it. Try it opens New run; Write
// with AI opens a panel that has AI write it (an author run) and puts its draft in the editor, to
// be checked and saved like any test; "Keep as a test" on an agent step opens on the test it
// crystallized, saved the same way. Its help lists the agent tests (skills) an `agent` step may name, loaded
// when asked for. Leaving with text not saved asks first.

const props = defineProps<{ path: string | null }>();
const router = useRouter();
const ids = { path: useId(), text: useId() };

const pathText = ref(props.path ?? "");
const text = ref("");
const opened = ref("");
const problems = ref<ITestProblem[]>([]);
const checking = ref(false);
const saving = ref(false);
const saveError = ref<string | null>(null);
const writingWithAi = ref(false);
const skillsShown = ref(false);
const tab = ref<"builder" | "yaml">("builder");
// A recording's screen stands beside the steps: the page takes more of the width meanwhile.
const recording = ref(false);
const draftNote = ref<{ tone: "pass" | "flaky"; text: string } | null>(null);

// A test an agent run crystallized ("Keep as a test" on its step): the editor opens on it, once.
const started = props.path === null ? testStart.value : null;
testStart.value = null;
if (started !== null) {
  text.value = started.yaml;
  pathText.value = started.path;
  draftNote.value = { tone: "pass", text: started.note };
}

const { value: current } = useStoredTest(() => props.path);
const { value: scaffolds } = useScaffolds();
const editing = computed(() => mayEditTests());

useTitle(
  computed(() =>
    props.path === null
      ? "New test · Tests · Nemo"
      : `New version of ${props.path} · Tests · Nemo`
  )
);

watch(current, (test) => {
  if (test !== null && text.value === "") {
    text.value = test.yaml;
    opened.value = test.yaml;
  }
});

const builder = useTestBuilder(text, problems, pathText);

// The tab a visit starts on, decided by the first text: Builder when the builder can show it (or
// give it a first test), YAML when it cannot. After that the person chooses.
let tabChosen = false;
watch(
  text,
  (value) => {
    if (tabChosen || value.trim() === "") {
      return;
    }
    tabChosen = true;
    tab.value =
      builder.outline.value.state === "outline" || canAddFirstTest(value)
        ? "builder"
        : "yaml";
  },
  { immediate: true }
);

function chooseTab(value: string | number): void {
  tabChosen = true;
  tab.value = value === "yaml" ? "yaml" : "builder";
}

// The problems the page lists: every one on the YAML tab, only those with no block on the Builder.
const listedProblems = computed(() =>
  tab.value === "builder" && builder.outline.value.state === "outline"
    ? builder.unplaced.value
    : problems.value
);

const crumbs = computed((): ICrumb[] =>
  props.path === null
    ? [{ label: "Tests", to: testsPath() }]
    : [
        { label: "Tests", to: testsPath() },
        { label: props.path, to: storedTestPath(props.path), mono: true },
      ]
);

function startFrom(yaml: string): void {
  text.value = yaml
    .replace(/^# yaml-language-server:.*\n/m, "")
    .replace(/__SUITE__/g, suiteOf(pathText.value));
}

/** The folder an AI draft goes in: the environment's own (its branch has tests there), else authored/. */
async function folderFor(env: string): Promise<string> {
  try {
    const list = await getJson(
      `/api/tests?${new URLSearchParams({ env })}`,
      testListSchema
    );
    const own = [...list.repo, ...list.stored.map((test) => test.path)].some(
      (file) => file.startsWith(`${env}/`) || file.startsWith(`tests/${env}/`)
    );
    return own ? env : "authored";
  } catch {
    return "authored";
  }
}

async function takeDraft(draft: {
  file: string;
  yaml: string;
  verified: boolean;
  env: string;
}): Promise<void> {
  if (
    text.value.trim() !== "" &&
    text.value !== draft.yaml &&
    !window.confirm("Replace the text in the editor with the AI's draft?")
  ) {
    return;
  }
  text.value = draft.yaml;
  if (pathText.value.trim() === "") {
    pathText.value = `${await folderFor(draft.env)}/${draft.file}`;
  }
  draftNote.value = draft.verified
    ? {
        tone: "pass",
        text: "The AI's draft passed its own run. Read it, then save it.",
      }
    : {
        tone: "flaky",
        text: "The AI's draft did not pass its own run: fix it (Try it) before saving.",
      };
}

const runCheck = useDebounceFn(async () => {
  if (pathText.value.trim() === "" || text.value.trim() === "") {
    problems.value = [];
    return;
  }
  checking.value = true;
  try {
    problems.value = (
      await checkTest(pathText.value.trim(), text.value)
    ).problems;
  } catch (failure) {
    problems.value = [
      { severity: "error", message: messageOf(failure), line: null },
    ];
  } finally {
    checking.value = false;
  }
}, 600);

watch([text, pathText], () => void runCheck());

const unsaved = computed(
  () => text.value !== opened.value && text.value.trim() !== ""
);
const canSave = computed(
  () =>
    editing.value.allowed &&
    !saving.value &&
    !checking.value &&
    pathText.value.trim() !== "" &&
    text.value.trim() !== "" &&
    unsaved.value &&
    !problems.value.some((problem) => problem.severity === "error")
);

async function save(): Promise<void> {
  saving.value = true;
  saveError.value = null;
  try {
    const saved = await saveTest(
      pathText.value.trim(),
      text.value,
      current.value?.hash ?? null
    );
    opened.value = text.value;
    await router.push(storedTestPath(saved.path));
  } catch (failure) {
    saveError.value = messageOf(failure);
  } finally {
    saving.value = false;
  }
}

onBeforeRouteLeave(
  () => !unsaved.value || window.confirm("Leave without saving this test?")
);
</script>

<template>
  <PageBar :crumbs="crumbs">
    {{ path === null ? "New test" : "New version" }}
  </PageBar>

  <div
    class="mx-auto w-full space-y-4 px-4 pt-5"
    :class="recording && tab === 'builder' ? 'max-w-6xl' : 'max-w-4xl'"
    style="--builder-bar-offset: 3.5rem"
  >
    <PermissionNote :permission="editing" />

    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div class="flex min-w-72 flex-1 items-center gap-2">
        <Label
          :for="ids.path"
          class="shrink-0 font-mono text-xs text-muted-foreground"
          title="The first folder decides where it runs: an environment's own folder (demo/), or any other for the environments without one."
          >tests/</Label
        >
        <Input
          :id="ids.path"
          v-model="pathText"
          class="h-8 font-mono text-sm"
          placeholder="staging/pricing.test.yaml"
          :disabled="path !== null"
          aria-describedby="path-help"
        />
      </div>
      <div v-if="path === null" class="flex flex-wrap items-center gap-1.5">
        <span class="text-xs text-muted-foreground">Start from</span>
        <Button
          v-for="scaffold in scaffolds ?? []"
          :key="scaffold.tier"
          size="xs"
          variant="outline"
          @click="startFrom(scaffold.yaml)"
        >
          {{ scaffold.tier }}
        </Button>
        <Button
          size="xs"
          :variant="writingWithAi ? 'secondary' : 'outline'"
          :aria-expanded="writingWithAi"
          @click="writingWithAi = !writingWithAi"
        >
          <SparklesIcon aria-hidden="true" />
          Write with AI
        </Button>
      </div>
      <p id="path-help" class="sr-only">
        The first folder decides where it runs: an environment's own folder
        (demo/), or any other for the environments without one.
      </p>
    </div>

    <AuthorTestPanel
      v-if="path === null"
      v-show="writingWithAi"
      @draft="takeDraft"
    />
    <NoteBanner v-if="draftNote !== null" :tone="draftNote.tone">{{
      draftNote.text
    }}</NoteBanner>
    <NoteBanner v-if="saveError !== null" tone="fail">{{
      saveError
    }}</NoteBanner>

    <ul
      v-if="listedProblems.length > 0"
      class="space-y-1"
      aria-label="Problems"
    >
      <li
        v-for="(problem, index) in listedProblems"
        :key="index"
        class="text-sm"
        :class="problem.severity === 'error' ? 'text-fail' : 'text-flaky'"
      >
        <span v-if="problem.line !== null" class="font-mono"
          >line {{ problem.line }}:
        </span>
        {{ problem.message }}
      </li>
    </ul>

    <TestBuilder
      v-if="tab === 'builder'"
      :builder="builder"
      @recording="recording = $event"
    />
    <div v-else class="space-y-2">
      <Label :for="ids.text">The test (YAML)</Label>
      <Textarea
        :id="ids.text"
        v-model="text"
        class="min-h-96 font-mono text-xs"
        spellcheck="false"
      />
    </div>

    <div class="space-y-1.5">
      <Button
        variant="ghost"
        size="xs"
        class="-mx-2 text-muted-foreground"
        :aria-expanded="skillsShown"
        @click="skillsShown = !skillsShown"
      >
        <ChevronRightIcon
          class="transition-transform"
          :class="skillsShown ? 'rotate-90' : ''"
          aria-hidden="true"
        />
        Use an agent test (skill) by name
      </Button>
      <AgentStepSkills v-if="skillsShown" />
    </div>

    <!-- Always on screen, where the steps are added: how to edit it, what the check says, Try it, Save. -->
    <div
      class="sticky bottom-0 z-20 -mx-4 flex h-14 items-center gap-3 border-t bg-background px-4"
    >
      <div
        class="flex shrink-0 items-center rounded-md border p-0.5"
        role="group"
        aria-label="How to edit the test"
      >
        <Button
          size="xs"
          :variant="tab === 'builder' ? 'secondary' : 'ghost'"
          :aria-pressed="tab === 'builder'"
          @click="chooseTab('builder')"
          >Builder</Button
        >
        <Button
          size="xs"
          :variant="tab === 'yaml' ? 'secondary' : 'ghost'"
          :aria-pressed="tab === 'yaml'"
          @click="chooseTab('yaml')"
          >YAML</Button
        >
      </div>
      <p class="min-w-0 flex-1 truncate text-xs" aria-live="polite">
        <span v-if="listedProblems.length > 0" class="text-fail"
          >{{ listedProblems.length }}
          {{ listedProblems.length === 1 ? "problem" : "problems" }}: see
          above</span
        >
        <span v-else-if="pathText.trim() === ''" class="text-muted-foreground"
          >Name its file (tests/…) to save it</span
        >
        <span
          v-else-if="problems.length === 0 && text.trim() !== '' && !checking"
          class="text-pass"
          >The check finds nothing wrong. A run is the final word: Try it.</span
        >
      </p>
      <Button variant="outline" @click="openNewRun()">Try it</Button>
      <Button :disabled="!canSave" @click="save">
        {{
          saving
            ? "Saving…"
            : path === null
            ? "Save the test"
            : "Save a new version"
        }}
      </Button>
    </div>
  </div>
</template>
