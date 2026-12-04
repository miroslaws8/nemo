<script setup lang="ts">
import { computed, ref, useId, watch } from "vue";
import NoteBanner from "@/components/NoteBanner.vue";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { mayActOn } from "@/state/access";
import { consoleConfig } from "@/state/config";

// Where a recording starts: an environment (never a guarded one: the test runs there too, but it
// is recorded elsewhere) and a page of its site. What is done while recording is real data.

const props = defineProps<{
  // The page to start on: the selected test's last Go to, else "/".
  startPath: string;
  busy: boolean;
  failure: string | null;
}>();
const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ start: [env: string, path: string] }>();

const ids = { env: useId(), path: useId() };
const SITE_PATH = /^\/(?![/\\])[^\s\p{Cc}]{0,499}$/u;

const environments = computed(
  () =>
    consoleConfig.value?.environments.filter(
      (environment) => !environment.guarded
    ) ?? []
);
const env = ref<string>("");
const path = ref(props.startPath);

watch(open, (isOpen) => {
  if (isOpen) {
    path.value = props.startPath;
    const names = environments.value.map((environment) => environment.name);
    if (!names.includes(env.value)) {
      const preferred = consoleConfig.value?.defaultEnvironment ?? "";
      env.value = names.includes(preferred) ? preferred : names[0] ?? "";
    }
  }
});

const site = computed(
  () =>
    environments.value.find((environment) => environment.name === env.value)
      ?.baseUrl ?? ""
);
const permission = computed(() =>
  env.value === ""
    ? { allowed: false, reason: "Pick an environment." }
    : mayActOn(env.value)
);
const pathProblem = computed(() =>
  SITE_PATH.test(path.value)
    ? null
    : "A page of the site: a path starting with / (like /pricing)."
);

function submit(): void {
  if (permission.value.allowed && pathProblem.value === null) {
    emit("start", env.value, path.value);
  }
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>Record on the site</DialogTitle>
        <DialogDescription>
          A browser on the console opens the site, signed in as its test
          account. What you do there becomes steps after the selected block.
        </DialogDescription>
      </DialogHeader>
      <form class="space-y-3" @submit.prevent="submit">
        <div class="space-y-1">
          <Label :for="ids.env">Environment</Label>
          <Select v-model="env">
            <SelectTrigger :id="ids.env" class="w-full" data-field="record-env">
              <SelectValue placeholder="An environment" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem
                v-for="environment in environments"
                :key="environment.name"
                :value="environment.name"
                >{{ environment.name }}</SelectItem
              >
            </SelectContent>
          </Select>
          <p class="text-xs text-muted-foreground">
            Guarded environments are not offered: record on another one; the
            test runs there too.
          </p>
        </div>
        <div class="space-y-1">
          <Label :for="ids.path">Start on</Label>
          <div class="flex items-center gap-1">
            <span class="truncate text-xs text-muted-foreground">{{
              site
            }}</span>
            <Input
              :id="ids.path"
              v-model="path"
              class="font-mono text-xs"
              data-field="record-path"
            />
          </div>
          <p v-if="pathProblem !== null" class="text-xs text-fail">
            {{ pathProblem }}
          </p>
        </div>
        <NoteBanner v-if="env !== ''" tone="flaky">
          What you create while recording is real data on {{ env }}, and the
          recording itself is not cleaned up.
        </NoteBanner>
        <NoteBanner v-if="!permission.allowed && env !== ''" tone="fail">{{
          permission.reason
        }}</NoteBanner>
        <NoteBanner v-if="failure !== null" tone="fail" alert>{{
          failure
        }}</NoteBanner>
        <DialogFooter>
          <Button variant="ghost" type="button" @click="open = false"
            >Cancel</Button
          >
          <Button
            type="submit"
            :disabled="busy || !permission.allowed || pathProblem !== null"
            data-builder="record-start"
          >
            {{ busy ? "Opening the site…" : "Start recording" }}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
