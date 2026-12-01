<script setup lang="ts">
import { useTitle } from "@vueuse/core";
import { nextTick, onMounted, watch } from "vue";
import { useRoute } from "vue-router";
import helpText from "../../../../docs/console-help.md?raw";
import PageBar from "@/components/PageBar.vue";
import { helpDocument } from "@/lib/help";

// The guide for the people who use the console (docs/console-help.md, read at build time): a
// table of contents beside the text from `lg` up, above it below. A link to `/help#<anchor>`
// (the "?" next to a feature) opens at that heading.

useTitle("Help");
const route = useRoute();
const help = helpDocument(helpText);

// Scroll to the heading the address names (the panel scrolls, not the window).
async function scrollToHash(): Promise<void> {
  await nextTick();
  const id = decodeURIComponent(route.hash.slice(1));
  if (id === "") {
    return;
  }
  document.getElementById(id)?.scrollIntoView();
}

onMounted(scrollToHash);
watch(() => route.hash, scrollToHash);
</script>

<template>
  <PageBar>Help</PageBar>

  <div
    class="mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-6 px-4 py-6 lg:flex-row lg:items-start lg:gap-10"
  >
    <nav
      aria-label="On this page"
      class="shrink-0 rounded-md border px-3 py-2 text-sm lg:sticky lg:top-17 lg:max-h-[calc(100vh-6rem)] lg:w-56 lg:overflow-y-auto lg:border-0 lg:px-0 lg:py-0"
    >
      <p class="mb-1 text-xs font-medium text-faint">On this page</p>
      <ul class="flex flex-wrap gap-x-4 gap-y-0.5 lg:grid">
        <li
          v-for="heading in help.toc"
          :key="heading.id"
          :class="heading.level === 3 ? 'hidden lg:block' : ''"
        >
          <RouterLink
            :to="{ name: 'help', hash: `#${heading.id}` }"
            replace
            class="block truncate rounded-sm py-0.5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
            :class="[
              heading.level === 3 ? 'pl-4 text-xs' : 'font-medium',
              route.hash === `#${heading.id}`
                ? 'text-foreground'
                : 'text-muted-foreground',
            ]"
            :aria-current="route.hash === `#${heading.id}` ? 'true' : undefined"
            >{{ heading.text }}</RouterLink
          >
        </li>
      </ul>
    </nav>

    <!-- eslint-disable-next-line vue/no-v-html -- our own text, rendered at build time -->
    <article class="help-text min-w-0 flex-1" v-html="help.html" />
  </div>
</template>

<style scoped>
.help-text {
  font-size: 0.8125rem;
  line-height: 1.375rem;
  color: var(--foreground);
  overflow-wrap: anywhere;
}
.help-text :deep(h1) {
  margin-bottom: 0.75rem;
  font-size: 1.375rem;
  line-height: 1.75rem;
  font-weight: 600;
  letter-spacing: -0.02em;
}
.help-text :deep(h2) {
  margin-top: 2.25rem;
  margin-bottom: 0.5rem;
  padding-top: 1.25rem;
  border-top: 1px solid var(--border);
  font-size: 1.0625rem;
  line-height: 1.5rem;
  font-weight: 600;
  letter-spacing: -0.01em;
  scroll-margin-top: 3.5rem;
}
.help-text :deep(h3) {
  margin-top: 1.5rem;
  margin-bottom: 0.25rem;
  font-size: 0.9375rem;
  font-weight: 600;
  scroll-margin-top: 3.5rem;
}
.help-text :deep(p),
.help-text :deep(ul),
.help-text :deep(ol),
.help-text :deep(table),
.help-text :deep(pre),
.help-text :deep(blockquote) {
  margin-top: 0.625rem;
}
.help-text :deep(ul),
.help-text :deep(ol) {
  padding-left: 1.25rem;
}
.help-text :deep(ul) {
  list-style: disc;
}
.help-text :deep(ol) {
  list-style: decimal;
}
.help-text :deep(li) {
  margin-top: 0.25rem;
}
.help-text :deep(li > ul),
.help-text :deep(li > ol) {
  margin-top: 0.25rem;
}
.help-text :deep(a) {
  color: var(--run);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.help-text :deep(strong) {
  font-weight: 600;
}
.help-text :deep(code) {
  border-radius: var(--radius-sm);
  background: var(--muted);
  padding: 0.0625rem 0.3125rem;
  font-family: var(--font-mono);
  font-size: 0.75rem;
}
.help-text :deep(pre) {
  overflow-x: auto;
  border-radius: var(--radius-md);
  background: var(--muted);
  padding: 0.625rem 0.75rem;
}
.help-text :deep(pre code) {
  background: none;
  padding: 0;
}
.help-text :deep(blockquote) {
  border-left: 2px solid var(--border);
  padding-left: 0.75rem;
  color: var(--muted-foreground);
}
.help-text :deep(hr) {
  margin: 1.5rem 0;
  border-color: var(--border);
}
/* A wide table scrolls inside itself, never the page. */
.help-text :deep(table) {
  display: block;
  max-width: 100%;
  overflow-x: auto;
  border-collapse: collapse;
}
.help-text :deep(th),
.help-text :deep(td) {
  border: 1px solid var(--border);
  padding: 0.25rem 0.625rem;
  text-align: left;
  vertical-align: top;
  overflow-wrap: normal;
}
.help-text :deep(th) {
  background: var(--muted);
  font-weight: 600;
  white-space: nowrap;
}
.help-text :deep(img) {
  max-width: 100%;
  border-radius: var(--radius-md);
}
</style>
