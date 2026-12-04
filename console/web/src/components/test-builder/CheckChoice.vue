<script setup lang="ts">
import type { IStepValue } from "@shared/types";
import { ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { IPickedElement } from "@/types";

// Check mode: after a click on the recording's screen, what to check about that element: that it
// is visible, hidden, has a text (its own, prefilled), or the page's address.

const props = defineProps<{ picked: IPickedElement | null }>();
const emit = defineEmits<{ choose: [step: IStepValue]; cancel: [] }>();

const text = ref("");
watch(
  () => props.picked,
  (picked) => {
    text.value = picked?.text ?? "";
  }
);

function choose(step: IStepValue): void {
  emit("choose", step);
}

function onOpen(open: boolean): void {
  if (!open) {
    emit("cancel");
  }
}
</script>

<template>
  <Dialog :open="picked !== null" @update:open="onOpen">
    <DialogContent v-if="picked !== null" class="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>Check {{ picked.words }}</DialogTitle>
        <DialogDescription>
          What should a run find about it?
          <span v-if="picked.fragile" class="text-flaky"
            >It is found by its place on the page (fragile).</span
          >
        </DialogDescription>
      </DialogHeader>
      <div class="space-y-3">
        <div class="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            data-check="visible"
            @click="choose({ keyword: 'expect_visible', args: picked.target })"
            >It is visible</Button
          >
          <Button
            size="sm"
            variant="outline"
            data-check="hidden"
            @click="choose({ keyword: 'expect_hidden', args: picked.target })"
            >It is hidden</Button
          >
          <Button
            size="sm"
            variant="outline"
            data-check="url"
            @click="
              choose({ keyword: 'expect_url', args: { contains: picked.path } })
            "
            >The page's address has {{ picked.path }}</Button
          >
        </div>
        <form
          class="space-y-1"
          @submit.prevent="
            text.trim() !== '' &&
              choose({
                keyword: 'expect',
                args: { ...picked.target, contains: text.trim() },
              })
          "
        >
          <Label for="check-text">It has this text</Label>
          <div class="flex gap-2">
            <Input id="check-text" v-model="text" data-field="check-text" />
            <Button
              size="sm"
              type="submit"
              :disabled="text.trim() === ''"
              data-check="text"
              >Check the text</Button
            >
          </div>
        </form>
      </div>
    </DialogContent>
  </Dialog>
</template>
