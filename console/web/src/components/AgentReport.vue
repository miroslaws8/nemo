<script setup lang="ts">
import { reportNodes } from "@/lib/report-markdown";

// An agent's report with its Markdown shown as headings, lists, tables and code
// (lib/report-markdown.ts: nothing of it becomes HTML).

const props = defineProps<{ text: string }>();

const ReportBody = () => reportNodes(props.text);
</script>

<template>
  <div class="min-w-0 space-y-2 leading-relaxed break-words">
    <ReportBody />
  </div>
</template>
