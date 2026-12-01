import { Marked } from "marked";
import type { Token, Tokens } from "marked";
import type { IHelpDocument, IHelpHeading } from "@/types";

// The help text (docs/console-help.md) as HTML with an id on every heading, and the headings of
// level 2 and 3 as a table of contents. The ids come from the heading's words, so a link to
// `/help#ai-answers-on-steps` stays the same while the text is edited.

// Lowercase, no punctuation, spaces as hyphens.
export function slugOf(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

function isHeading(token: Token): token is Tokens.Heading {
  return token.type === "heading";
}

function isExternal(href: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(href);
}

export function helpDocument(markdown: string): IHelpDocument {
  const toc: IHelpHeading[] = [];
  const taken = new Set<string>();
  const idOf = new WeakMap<Tokens.Heading, string>();

  // One parser per call: its hooks keep no state between documents.
  const parser = new Marked({
    walkTokens(token) {
      if (!isHeading(token)) {
        return;
      }
      const heading = token;
      const base = slugOf(heading.text);
      let id = base;
      for (let copy = 2; taken.has(id); copy += 1) {
        id = `${base}-${copy}`;
      }
      taken.add(id);
      idOf.set(heading, id);
      if (heading.depth === 2 || heading.depth === 3) {
        toc.push({ id, text: heading.text, level: heading.depth });
      }
    },
    renderer: {
      heading(heading) {
        const slug = idOf.get(heading) ?? "";
        const inner = this.parser.parseInline(heading.tokens);
        return `<h${heading.depth} id="${slug}">${inner}</h${heading.depth}>\n`;
      },
      link(link) {
        const inner = this.parser.parseInline(link.tokens);
        const title = link.title === null ? "" : ` title="${link.title}"`;
        const external = isExternal(link.href)
          ? ' target="_blank" rel="noopener"'
          : "";
        return `<a href="${link.href}"${title}${external}>${inner}</a>`;
      },
    },
  });

  const html = parser.parse(markdown, { async: false });
  return { html, toc };
}
