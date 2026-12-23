import { Marked } from "marked";
import type { MarkedToken, Token, Tokens } from "marked";
import { h } from "vue";
import type { VNode } from "vue";

// An agent's report (Markdown) as Vue nodes, never as HTML: the agent writes it from pages nobody
// here controls, so its raw HTML shows as text, an image as its words (nothing is loaded), and
// only an http(s) link can be clicked.

type IReportNode = VNode | string;

// A new line in the report stays a new line, as the agent wrote it.
const parser = new Marked({ gfm: true, breaks: true });

const OWN_TYPES: ReadonlySet<string> = new Set<MarkedToken["type"]>([
  "blockquote",
  "br",
  "code",
  "codespan",
  "def",
  "del",
  "em",
  "escape",
  "heading",
  "hr",
  "html",
  "image",
  "link",
  "list",
  "list_item",
  "paragraph",
  "space",
  "strong",
  "table",
  "text",
]);

const CODE_CLASS = "rounded-sm bg-muted px-1 py-px font-mono text-[0.85em]";
const BLOCK_CODE_CLASS =
  "overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-xs leading-5";
const LINK_CLASS =
  "rounded-sm text-run underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50";
const CELL_CLASS = "border px-2 py-1 align-top";

// Narrows marked's open token type to the ones it makes itself.
function isOwnToken(token: Token): token is MarkedToken {
  return OWN_TYPES.has(token.type);
}

function isWebLink(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

function nodesOf(tokens: Token[]): IReportNode[] {
  return tokens.flatMap((token) =>
    isOwnToken(token) ? nodesOfToken(token) : [token.raw]
  );
}

function tableCell(tag: "th" | "td", cell: Tokens.TableCell): VNode {
  return h(
    tag,
    {
      class: tag === "th" ? `${CELL_CLASS} bg-muted font-medium` : CELL_CLASS,
      style: { textAlign: cell.align ?? "left" },
    },
    nodesOf(cell.tokens)
  );
}

function table(token: Tokens.Table): VNode {
  const head = h(
    "tr",
    token.header.map((cell) => tableCell("th", cell))
  );
  const rows = token.rows.map((row) =>
    h(
      "tr",
      row.map((cell) => tableCell("td", cell))
    )
  );
  return h("div", { class: "overflow-x-auto" }, [
    h("table", { class: "border-collapse" }, [
      h("thead", [head]),
      h("tbody", rows),
    ]),
  ]);
}

function listItem(item: Tokens.ListItem): VNode {
  const inner = nodesOf(item.tokens);
  return h(
    "li",
    { class: "space-y-1" },
    item.task ? [item.checked === true ? "☑ " : "☐ ", ...inner] : inner
  );
}

function list(token: Tokens.List): VNode {
  const items = token.items.map(listItem);
  return token.ordered
    ? h(
        "ol",
        {
          class: "list-decimal space-y-1 pl-6",
          start: token.start === "" ? 1 : token.start,
        },
        items
      )
    : h("ul", { class: "list-disc space-y-1 pl-5" }, items);
}

function nodesOfToken(token: MarkedToken): IReportNode[] {
  switch (token.type) {
    case "space":
    case "def":
      return [];
    case "br":
      return [h("br")];
    case "hr":
      return [h("hr")];
    case "heading":
      // The heading above the report is of level 2.
      return [
        h(
          `h${Math.min(6, token.depth + 2)}`,
          { class: "pt-1 font-semibold" },
          nodesOf(token.tokens)
        ),
      ];
    case "paragraph":
      return [h("p", nodesOf(token.tokens))];
    case "text":
      return token.tokens === undefined ? [token.text] : nodesOf(token.tokens);
    case "escape":
      return [token.text];
    case "html":
      return [token.raw];
    case "strong":
      return [h("strong", { class: "font-semibold" }, nodesOf(token.tokens))];
    case "em":
      return [h("em", nodesOf(token.tokens))];
    case "del":
      return [h("del", nodesOf(token.tokens))];
    case "codespan":
      return [h("code", { class: CODE_CLASS }, token.text)];
    case "code":
      return [h("pre", { class: BLOCK_CODE_CLASS }, token.text)];
    case "blockquote":
      return [
        h(
          "blockquote",
          { class: "space-y-2 border-l-2 pl-3 text-muted-foreground" },
          nodesOf(token.tokens)
        ),
      ];
    case "list":
      return [list(token)];
    case "list_item":
      return [listItem(token)];
    case "table":
      return [table(token)];
    case "link":
      return isWebLink(token.href)
        ? [
            h(
              "a",
              {
                href: token.href,
                target: "_blank",
                rel: "noopener noreferrer",
                class: LINK_CLASS,
              },
              nodesOf(token.tokens)
            ),
          ]
        : nodesOf(token.tokens);
    case "image":
      return [token.text === "" ? token.href : token.text];
  }
}

/** The report's Markdown as nodes to show. */
export function reportNodes(markdown: string): IReportNode[] {
  return nodesOf(parser.lexer(markdown));
}
