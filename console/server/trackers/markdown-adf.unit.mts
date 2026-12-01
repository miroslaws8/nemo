import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { markdownToAdf } from "./markdown-adf.ts";

describe("markdownToAdf", () => {
  it("a heading, a list and a link", () => {
    const document = markdownToAdf(
      "## Problem\n\n- one\n- two [docs](https://a.example/x)\n\nSee https://b.example/y now"
    );
    assert.deepEqual(document, {
      type: "doc",
      version: 1,
      content: [
        {
          type: "heading",
          attrs: { level: 2 },
          content: [{ type: "text", text: "Problem" }],
        },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                { type: "paragraph", content: [{ type: "text", text: "one" }] },
              ],
            },
            {
              type: "listItem",
              content: [
                {
                  type: "paragraph",
                  content: [
                    { type: "text", text: "two " },
                    {
                      type: "text",
                      text: "docs",
                      marks: [
                        {
                          type: "link",
                          attrs: { href: "https://a.example/x" },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "See " },
            {
              type: "text",
              text: "https://b.example/y",
              marks: [{ type: "link", attrs: { href: "https://b.example/y" } }],
            },
            { type: "text", text: " now" },
          ],
        },
      ],
    });
  });

  it("bold and inline code marks", () => {
    assert.deepEqual(markdownToAdf("a **b** and `c`").content, [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "a " },
          { type: "text", text: "b", marks: [{ type: "strong" }] },
          { type: "text", text: " and " },
          { type: "text", text: "c", marks: [{ type: "code" }] },
        ],
      },
    ]);
  });

  it("a fenced code block keeps its lines", () => {
    assert.deepEqual(
      markdownToAdf("```\nline 1\n\n  line 3\n```\nafter").content,
      [
        {
          type: "codeBlock",
          content: [{ type: "text", text: "line 1\n\n  line 3" }],
        },
        { type: "paragraph", content: [{ type: "text", text: "after" }] },
      ]
    );
  });

  it("a fence holding only an empty line is a code block without content", () => {
    assert.deepEqual(markdownToAdf("```\n\n```").content, [
      { type: "codeBlock", content: [] },
    ]);
  });

  it("keeps a paragraph's line breaks", () => {
    assert.deepEqual(markdownToAdf("first\nsecond **b**").content, [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "first" },
          { type: "hardBreak" },
          { type: "text", text: "second " },
          { type: "text", text: "b", marks: [{ type: "strong" }] },
        ],
      },
    ]);
  });

  it("an empty text is an empty paragraph", () => {
    assert.deepEqual(markdownToAdf("").content, [
      { type: "paragraph", content: [] },
    ]);
  });
});
