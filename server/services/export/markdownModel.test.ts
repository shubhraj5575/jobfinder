import { describe, it, expect } from "vitest";
import { parseMarkdownBlocks, type Block } from "./markdownModel.ts";

describe("parseMarkdownBlocks", () => {
  it("empty string produces no blocks", () => {
    expect(parseMarkdownBlocks("")).toEqual([]);
  });

  it("parses a heading with its level and plain text", () => {
    const blocks = parseMarkdownBlocks("# Title");
    expect(blocks).toEqual([
      { type: "heading", level: 1, inline: [{ text: "Title" }] },
    ]);
  });

  it("parses headings of different levels", () => {
    const blocks = parseMarkdownBlocks("## Subtitle");
    expect(blocks[0]).toMatchObject({ type: "heading", level: 2 });
  });

  it("parses a simple paragraph", () => {
    const blocks = parseMarkdownBlocks("Just a plain paragraph.");
    expect(blocks).toEqual([
      { type: "paragraph", inline: [{ text: "Just a plain paragraph." }] },
    ]);
  });

  it("parses bold and italic inline runs within a paragraph", () => {
    const blocks = parseMarkdownBlocks("Some **bold** and *italic* text.");
    expect(blocks).toEqual([
      {
        type: "paragraph",
        inline: [
          { text: "Some " },
          { text: "bold", bold: true },
          { text: " and " },
          { text: "italic", italic: true },
          { text: " text." },
        ],
      },
    ]);
  });

  it("parses nested bold+italic as both flags set", () => {
    const blocks = parseMarkdownBlocks("A ___strong-em___ run.");
    const p = blocks[0] as Extract<Block, { type: "paragraph" }>;
    const run = p.inline.find((r) => r.text === "strong-em");
    expect(run).toEqual({ text: "strong-em", bold: true, italic: true });
  });

  it("converts links to plain text with the URL appended", () => {
    const blocks = parseMarkdownBlocks("See [my site](https://example.com) for more.");
    const p = blocks[0] as Extract<Block, { type: "paragraph" }>;
    expect(p.inline).toEqual([
      { text: "See " },
      { text: "my site (https://example.com)" },
      { text: " for more." },
    ]);
  });

  it("converts code spans to plain text", () => {
    const blocks = parseMarkdownBlocks("Run `npm test` now.");
    const p = blocks[0] as Extract<Block, { type: "paragraph" }>;
    expect(p.inline).toEqual([
      { text: "Run " },
      { text: "npm test" },
      { text: " now." },
    ]);
  });

  it("treats a line break within a paragraph as a space", () => {
    const blocks = parseMarkdownBlocks("Line one\nLine two");
    const p = blocks[0] as Extract<Block, { type: "paragraph" }>;
    expect(p.inline.map((r) => r.text).join("")).toContain("Line one");
    expect(p.inline.map((r) => r.text).join("")).toContain("Line two");
  });

  it("parses an unordered list into a ListBlock", () => {
    const blocks = parseMarkdownBlocks("- item one\n- item two");
    expect(blocks).toEqual([
      {
        type: "list",
        ordered: false,
        items: [[{ text: "item one" }], [{ text: "item two" }]],
      },
    ]);
  });

  it("parses an ordered list into a ListBlock", () => {
    const blocks = parseMarkdownBlocks("1. first\n2. second");
    expect(blocks).toEqual([
      {
        type: "list",
        ordered: true,
        items: [[{ text: "first" }], [{ text: "second" }]],
      },
    ]);
  });

  it("parses list items with bold inline runs", () => {
    const blocks = parseMarkdownBlocks("- item with **bold** text");
    const list = blocks[0] as Extract<Block, { type: "list" }>;
    expect(list.items[0]).toEqual([
      { text: "item with " },
      { text: "bold", bold: true },
      { text: " text" },
    ]);
  });

  it("parses a mixed document: heading, paragraph, and list in order", () => {
    const md = "# Resume\n\nA short summary paragraph.\n\n- Skill one\n- Skill two\n";
    const blocks = parseMarkdownBlocks(md);
    expect(blocks.map((b) => b.type)).toEqual(["heading", "paragraph", "list"]);
  });

  it("degrades an unknown/unhandled block token (blockquote) to a plain paragraph", () => {
    const blocks = parseMarkdownBlocks("> A quoted line");
    expect(blocks).toEqual([
      { type: "paragraph", inline: [{ text: "A quoted line" }] },
    ]);
  });

  it("degrades a code block token to a plain paragraph", () => {
    const blocks = parseMarkdownBlocks("```\nconst x = 1;\n```");
    expect(blocks).toEqual([
      { type: "paragraph", inline: [{ text: "const x = 1;" }] },
    ]);
  });

  it("drops horizontal rule tokens without emitting an empty block", () => {
    const blocks = parseMarkdownBlocks("Para one\n\n---\n\nPara two");
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "paragraph"]);
  });

  it("does not emit blocks for pure whitespace/space tokens", () => {
    const blocks = parseMarkdownBlocks("Para one\n\n\n\nPara two");
    expect(blocks.length).toBe(2);
  });

  // Loose lists (blank lines between items) wrap each item's content in a
  // paragraph token — common LLM output. Bold/italic must survive and no
  // literal ** asterisks may leak.
  it("parses a LOOSE list: bold survives and no literal ** leaks", () => {
    const blocks = parseMarkdownBlocks("- item **one**\n\n- item *two*\n");
    expect(blocks).toEqual([
      {
        type: "list",
        ordered: false,
        items: [
          [{ text: "item " }, { text: "one", bold: true }],
          [{ text: "item " }, { text: "two", italic: true }],
        ],
      },
    ]);
  });

  it("parses a loose ORDERED list with formatting intact", () => {
    const blocks = parseMarkdownBlocks("1. did **X**\n\n2. did Y\n");
    expect(blocks).toEqual([
      {
        type: "list",
        ordered: true,
        items: [
          [{ text: "did " }, { text: "X", bold: true }],
          [{ text: "did Y" }],
        ],
      },
    ]);
  });

  it("joins multiple paragraphs inside one loose list item with a space", () => {
    const blocks = parseMarkdownBlocks("- first para\n\n  second para\n\n- other item\n");
    const list = blocks[0] as Extract<Block, { type: "list" }>;
    expect(list.items.length).toBe(2);
    const joined = list.items[0].map((r) => r.text).join("");
    expect(joined).toBe("first para second para");
  });

  // Nested lists flatten to SIBLING items of the parent list (ATS-safe: no
  // literal dash markers leaking from raw markdown).
  it("flattens a nested list to sibling items with formatting intact", () => {
    const blocks = parseMarkdownBlocks(
      "- parent item\n  - child one\n  - child **two**\n- second parent\n"
    );
    expect(blocks).toEqual([
      {
        type: "list",
        ordered: false,
        items: [
          [{ text: "parent item" }],
          [{ text: "child one" }],
          [{ text: "child " }, { text: "two", bold: true }],
          [{ text: "second parent" }],
        ],
      },
    ]);
  });

  it("nested list items never leak literal dash markers", () => {
    const blocks = parseMarkdownBlocks("- parent\n  - child\n");
    const list = blocks[0] as Extract<Block, { type: "list" }>;
    for (const item of list.items) {
      for (const run of item) {
        expect(run.text).not.toContain("- ");
      }
    }
  });
});
