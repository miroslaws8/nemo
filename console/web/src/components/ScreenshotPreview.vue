<script setup lang="ts">
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { IScreenshot } from "@/types";

// A screenshot (the slot, usually its thumbnail) that opens large over the page: fitted to the
// window, or at its own size to read the small print. With several, the arrows go through them.

defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    shots: IScreenshot[];
    // Which of them the click opens.
    start?: number;
  }>(),
  { start: 0 }
);

const open = ref(false);
const index = ref(0);
const zoomed = ref(false);
const failed = ref(false);

const shown = computed(() => props.shots[index.value]);

watch(open, (isOpen) => {
  if (isOpen) {
    index.value = props.start;
    zoomed.value = false;
    failed.value = false;
  }
});
// Another screenshot, or a newer version of this one.
watch(
  () => shown.value?.url,
  () => {
    failed.value = false;
  }
);

function show(next: number): void {
  if (next >= 0 && next < props.shots.length) {
    index.value = next;
    zoomed.value = false;
  }
}

const KEY_MOVES: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };

// At its own size the arrows scroll the screenshot.
function moveByKey(event: KeyboardEvent): void {
  const move = KEY_MOVES[event.key];
  if (move === undefined || zoomed.value) {
    return;
  }
  event.preventDefault();
  show(index.value + move);
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogTrigger v-bind="$attrs"><slot /></DialogTrigger>
    <DialogContent
      class="flex h-[calc(100dvh-2rem)] flex-col gap-3 p-4 sm:max-w-[min(100%-2rem,96rem)]"
      :aria-describedby="undefined"
      @keydown="moveByKey"
    >
      <template v-if="shown !== undefined">
        <div class="-mt-1.5 flex min-h-7 items-center gap-1 pr-8">
          <DialogTitle
            class="min-w-0 flex-1 truncate text-sm font-medium"
            :title="shown.title"
            >{{ shown.title }}</DialogTitle
          >
          <template v-if="shots.length > 1">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Previous screenshot"
              :disabled="index === 0"
              @click="show(index - 1)"
            >
              <ChevronLeftIcon aria-hidden="true" />
            </Button>
            <span
              class="text-xs text-muted-foreground tabular-nums"
              aria-live="polite"
              >{{ index + 1 }} / {{ shots.length }}</span
            >
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Next screenshot"
              :disabled="index === shots.length - 1"
              @click="show(index + 1)"
            >
              <ChevronRightIcon aria-hidden="true" />
            </Button>
          </template>
          <Button
            size="icon-sm"
            variant="ghost"
            :aria-label="zoomed ? 'Fit to the window' : 'Show at full size'"
            :title="zoomed ? 'Fit to the window' : 'Show at full size'"
            :disabled="failed"
            @click="zoomed = !zoomed"
          >
            <ZoomOutIcon v-if="zoomed" aria-hidden="true" />
            <ZoomInIcon v-else aria-hidden="true" />
          </Button>
          <Button size="icon-sm" variant="ghost" as-child>
            <a
              :href="shown.url"
              target="_blank"
              rel="noopener"
              aria-label="Open in a new tab"
              title="Open in a new tab"
            >
              <ExternalLinkIcon aria-hidden="true" />
            </a>
          </Button>
        </div>
        <div
          class="flex min-h-0 flex-1 overflow-auto rounded-md bg-muted outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          :tabindex="zoomed ? 0 : undefined"
        >
          <p v-if="failed" class="m-auto text-sm text-muted-foreground">
            This screenshot could not be loaded.
          </p>
          <img
            v-else
            :key="shown.url"
            :src="shown.url"
            :alt="shown.title"
            class="m-auto"
            :class="
              zoomed
                ? 'max-w-none shrink-0 cursor-zoom-out'
                : 'max-h-full max-w-full cursor-zoom-in object-contain'
            "
            @click="zoomed = !zoomed"
            @error="failed = true"
          />
        </div>
      </template>
    </DialogContent>
  </Dialog>
</template>
