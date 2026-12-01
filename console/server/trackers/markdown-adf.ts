import type {
  IAdfBlock,
  IAdfDocument,
  IAdfListItem,
  IAdfParagraph,
  IAdfMark,
  IAdfText,
} from "../types";

// The inline forms, tried left to right: `code`, **bold**, [text](url), a bare http(s) link.
const INLINE_PATTERN =
  /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>)]+)/g;
const HEADING_PATTERN = /^(#{1,3}) +(.*)$/;
const BULLET_PATTERN = /^- +(.*)$/;
const FENCE = "```";

function textNode(text: string, mark?: IAdfMark): IAdfText {
  return mark === undefined
    ? { type: "text", text }
    : { type: "text", text, marks: [mark] };
}

function inlineNodes(line: string): IAdfText[] {
  const nodes: IAdfText[] = [];
  let position = 0;
  for (const match of line.matchAll(INLINE_PATTERN)) {
    if (match.index > position) {
      nodes.push(textNode(line.slice(position, match.index)));
    }
    const [, code, bold, linkText, linkUrl, bareUrl] = match;
    if (code !== undefined) {
      nodes.push(textNode(code, { type: "code" }));
    } else if (bold !== undefined) {
      nodes.push(textNode(bold, { type: "strong" }));
    } else if (linkText !== undefined && linkUrl !== undefined) {
      nodes.push(
        textNode(linkText, { type: "link", attrs: { href: linkUrl } })
      );
    } else if (bareUrl !== undefined) {
      nodes.push(textNode(bareUrl, { type: "link", attrs: { href: bareUrl } }));
    }
    position = match.index + match[0].length;
  }
  if (position < line.length) {
    nodes.push(textNode(line.slice(position)));
  }
  return nodes;
}

function headingLevel(hashes: string): 1 | 2 | 3 {
  if (hashes.length === 1) {
    return 1;
  }
  return hashes.length === 2 ? 2 : 3;
}

/** The Markdown an issue template is written in, as the Atlassian Document Format Jira takes. */
export function markdownToAdf(text: string): IAdfDocument {
  const blocks: IAdfBlock[] = [];
  const lines = text.split(/\r?\n/);
  let paragraph: string[] = [];
  let items: IAdfListItem[] = [];

  const closeParagraph = (): void => {
    if (paragraph.length > 0) {
      const content: IAdfParagraph["content"] = [];
      paragraph.forEach((line, lineIndex) => {
        if (lineIndex > 0) {
          content.push({ type: "hardBreak" });
        }
        content.push(...inlineNodes(line));
      });
      blocks.push({ type: "paragraph", content });
      paragraph = [];
    }
  };
  const closeList = (): void => {
    if (items.length > 0) {
      blocks.push({ type: "bulletList", content: items });
      items = [];
    }
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";
    if (line.trimStart().startsWith(FENCE)) {
      closeParagraph();
      closeList();
      const code: string[] = [];
      index++;
      while (index < lines.length && !(lines[index] ?? "").startsWith(FENCE)) {
        code.push(lines[index] ?? "");
        index++;
      }
      const codeText = code.join("\n");
      blocks.push({
        type: "codeBlock",
        content: codeText === "" ? [] : [textNode(codeText)],
      });
      continue;
    }
    const heading = HEADING_PATTERN.exec(line);
    const bullet = BULLET_PATTERN.exec(line);
    if (heading?.[1] !== undefined) {
      closeParagraph();
      closeList();
      blocks.push({
        type: "heading",
        attrs: { level: headingLevel(heading[1]) },
        content: inlineNodes(heading[2] ?? ""),
      });
    } else if (bullet !== null) {
      closeParagraph();
      items.push({
        type: "listItem",
        content: [{ type: "paragraph", content: inlineNodes(bullet[1] ?? "") }],
      });
    } else if (line.trim() === "") {
      closeParagraph();
      closeList();
    } else {
      closeList();
      paragraph.push(line.trim());
    }
  }
  closeParagraph();
  closeList();
  return {
    type: "doc",
    version: 1,
    content:
      blocks.length === 0 ? [{ type: "paragraph", content: [] }] : blocks,
  };
}
