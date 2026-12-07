<script setup lang="ts">
import { replaceRaw, setHeader } from "@shared/test-blocks";
import type { IOutlineHeader, IRawPart, ITierInfo } from "@shared/types";
import { ChevronRightIcon } from "@lucide/vue";
import { computed, ref, useId } from "vue";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ITestBuilder } from "@/composables/useTestBuilder";
import { consoleConfig } from "@/state/config";
import RawBlock from "./RawBlock.vue";

// The file's settings above its steps, folded to one line ("Test settings": the suite, the tier,
// the tags and the parts kept as written, like `each:`): opened, the suite's name, the tier with
// what each tier means in plain words, the tags, and those parts' YAML. A problem with them keeps
// it open.

const props = defineProps<{
  builder: ITestBuilder;
  header: IOutlineHeader;
  // The file's parts the builder keeps as written (each, setup, environments…).
  raw: IRawPart[];
}>();
const ids = { suite: useId(), tier: useId(), tags: useId(), form: useId() };
const opened = ref(false);

const problems = computed(() => props.builder.problemsOf({ kind: "header" }));
const open = computed(() => opened.value || problems.value.length > 0);
const tierInfo = computed(() => consoleConfig.value?.tiers ?? []);
const tiers = computed(() => {
  const named = tierInfo.value.map((tier) => tier.name);
  const current = props.header.tier;
  return current === "" || named.includes(current)
    ? named
    : [...named, current];
});

function tierWords(tier: ITierInfo): string {
  const writes = tier.readOnly
    ? "only looks: it creates no data, so it is safe on prod"
    : "may create data, deleted after a passing run";
  return tier.agent
    ? `${writes}; it may hand the page to the AI agent`
    : writes;
}

function tierTag(name: string): string {
  const tier = tierInfo.value.find((each) => each.name === name);
  if (tier === undefined) {
    return "";
  }
  return [tier.readOnly ? "read-only" : "creates data"]
    .concat(tier.agent ? ["AI agent"] : [])
    .join(" · ");
}

function inputText(event: Event): string {
  return event.target instanceof HTMLInputElement ? event.target.value : "";
}

function setSuite(event: Event): void {
  const suite = inputText(event).trim();
  if (suite !== "" && suite !== props.header.suite) {
    props.builder.edit((text) => setHeader(text, "suite", suite));
  }
}

function setTier(tier: string): void {
  if (tier !== props.header.tier) {
    props.builder.edit((text) => setHeader(text, "tier", tier));
  }
}

function setTags(event: Event): void {
  const tags = inputText(event)
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => tag !== "");
  if (tags.join("\n") !== props.header.tags.join("\n")) {
    props.builder.edit((text) => setHeader(text, "tags", tags));
  }
}
</script>

<template>
  <section
    class="rounded-lg border bg-background"
    :class="problems.length > 0 ? 'border-fail' : ''"
    aria-label="Test settings"
    data-builder="header"
  >
    <button
      type="button"
      class="flex w-full min-w-0 cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-3 py-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
      :aria-expanded="open"
      :aria-controls="ids.form"
      data-builder="settings-toggle"
      @click="opened = !open"
    >
      <ChevronRightIcon
        class="size-4 shrink-0 text-muted-foreground transition-transform"
        :class="open ? 'rotate-90' : ''"
        aria-hidden="true"
      />
      <span class="min-w-0 truncate text-sm font-medium">{{
        header.suite || "A test with no suite name"
      }}</span>
      <span
        v-if="header.tier !== ''"
        class="rounded-full border px-2 text-xs text-muted-foreground"
        >{{ header.tier
        }}{{
          tierTag(header.tier) === "" ? "" : ` · ${tierTag(header.tier)}`
        }}</span
      >
      <span
        v-if="header.tags.length > 0"
        class="rounded-full border px-2 text-xs text-muted-foreground"
        >tags: {{ header.tags.join(", ") }}</span
      >
      <span
        v-for="part in raw"
        :key="part.key"
        class="rounded-full border px-2 font-mono text-xs text-muted-foreground"
        >{{ part.key }}</span
      >
      <span class="ml-auto text-xs text-muted-foreground">Test settings</span>
    </button>

    <div v-if="open" :id="ids.form" class="space-y-3 px-3 pb-3">
      <div class="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div class="space-y-1">
          <Label :for="ids.suite" class="text-xs text-muted-foreground"
            >Suite name</Label
          >
          <Input
            :id="ids.suite"
            :key="`suite:${header.suite}`"
            :model-value="header.suite"
            data-field="suite"
            @change="setSuite"
          />
        </div>
        <div class="space-y-1">
          <Label :for="ids.tier" class="text-xs text-muted-foreground"
            >Tier</Label
          >
          <Select
            :model-value="header.tier"
            @update:model-value="setTier(String($event))"
          >
            <SelectTrigger :id="ids.tier" class="w-full" data-field="tier">
              <SelectValue placeholder="A tier" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="tier in tiers" :key="tier" :value="tier">{{
                tier
              }}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <ul
        v-if="tierInfo.length > 0"
        class="space-y-0.5 text-xs text-muted-foreground"
        aria-label="What each tier means"
        data-builder="tier-hint"
      >
        <li v-for="tier in tierInfo" :key="tier.name">
          <span
            class="font-medium"
            :class="tier.name === header.tier ? 'text-foreground' : ''"
            >{{ tier.name }}</span
          >
          {{ tierWords(tier) }}.
        </li>
      </ul>
      <div class="space-y-1">
        <Label :for="ids.tags" class="text-xs text-muted-foreground"
          >Tags (separated by commas)</Label
        >
        <Input
          :id="ids.tags"
          :key="`tags:${header.tags.join(',')}`"
          :model-value="header.tags.join(', ')"
          data-field="tags"
          @change="setTags"
        />
      </div>
      <ul v-if="problems.length > 0" class="space-y-0.5">
        <li
          v-for="(problem, index) in problems"
          :key="index"
          class="text-xs"
          :class="problem.severity === 'error' ? 'text-fail' : 'text-flaky'"
        >
          {{ problem.message }}
        </li>
      </ul>
      <RawBlock
        v-for="part in raw"
        :key="part.key"
        :text="part.text"
        :label="`The YAML of ${part.key}`"
        @apply="
          (rawText) =>
            builder.edit((text) => replaceRaw(text, part.key, rawText))
        "
      />
    </div>
  </section>
</template>
