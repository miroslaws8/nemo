<script setup lang="ts">
import { skillDetailSchema } from "@shared/api";
import { RocketIcon } from "@lucide/vue";
import { ref } from "vue";
import { toast } from "vue-sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { messageOf, postJson } from "@/lib/api";
import { promoteSkillUrl } from "@/lib/paths";
import { refusalOf } from "@/state/access";
import type { IPermission } from "@/types";
import DisabledReason from "./DisabledReason.vue";

// Makes one version of a stored agent test the one prod runs (its skill_channel), after a question:
// prod's checks, CI's after a deploy among them, run it from the next one on. Below `sm` its
// button keeps only its icon (the word stays for screen readers), so a version's row keeps one line.

const props = defineProps<{
  name: string;
  version: number;
  // The version prod runs now; null: none yet.
  prodVersion: number | null;
  permission: IPermission;
}>();
const emit = defineEmits<{ promoted: [] }>();

const open = ref(false);
const busy = ref(false);

async function promote(): Promise<void> {
  busy.value = true;
  try {
    await postJson(
      promoteSkillUrl(props.name),
      { version: props.version },
      skillDetailSchema
    );
    toast.success(`Prod runs ${props.name} v${props.version} now`);
    emit("promoted");
  } catch (error) {
    toast.error(`v${props.version} is not on prod: ${messageOf(error)}`);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <DisabledReason v-slot="{ describedBy }" :reason="refusalOf(permission)">
    <AlertDialog v-model:open="open">
      <AlertDialogTrigger as-child>
        <Button
          variant="outline"
          size="sm"
          :disabled="!permission.allowed || busy"
          :aria-describedby="describedBy"
        >
          <RocketIcon aria-hidden="true" />
          <span class="max-sm:sr-only">Promote to prod</span>
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent class="sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>Run v{{ version }} on prod?</AlertDialogTitle>
          <AlertDialogDescription>
            Prod's checks of {{ name }}, CI's after a deploy among them, run v{{
              version
            }}
            from the next one on<template v-if="prodVersion !== null">
              (now v{{ prodVersion }}: promote it again to go back)</template
            >. Staging and local keep running the newest version.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction @click="promote()">
            Promote v{{ version }}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </DisabledReason>
</template>
