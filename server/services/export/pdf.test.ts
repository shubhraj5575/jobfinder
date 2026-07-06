import { describe, it, expect } from "vitest";
import { renderPdfBuffer } from "./pdf.ts";
import type { Block } from "./markdownModel.ts";

const SAMPLE_BLOCKS: Block[] = [
  { type: "heading", level: 1, inline: [{ text: "Jane Doe" }] },
  {
    type: "paragraph",
    inline: [
      { text: "Experienced " },
      { text: "business analyst", bold: true },
      { text: " with a focus on " },
      { text: "data", italic: true },
      { text: "." },
    ],
  },
  {
    type: "list",
    ordered: false,
    items: [[{ text: "SQL" }], [{ text: "Tableau" }]],
  },
  {
    type: "list",
    ordered: true,
    items: [[{ text: "First step" }], [{ text: "Second step" }]],
  },
];

describe("renderPdfBuffer", () => {
  it("produces a buffer starting with the %PDF magic bytes", async () => {
    const buf = await renderPdfBuffer("Jane Doe Resume", SAMPLE_BLOCKS);
    expect(buf.subarray(0, 4).toString("latin1")).toBe("%PDF");
  });

  it("produces a non-trivial buffer length", async () => {
    const buf = await renderPdfBuffer("Jane Doe Resume", SAMPLE_BLOCKS);
    expect(buf.length).toBeGreaterThan(500);
  });

  it("handles an empty block list without throwing", async () => {
    const buf = await renderPdfBuffer("Empty Doc", []);
    expect(buf.subarray(0, 4).toString("latin1")).toBe("%PDF");
  });

  // The title belongs in PDF METADATA (the /Info dict, stored as a literal
  // uncompressed string), NOT rendered as body text above the resume's own
  // H1. Body text lives in FlateDecode streams, so a raw-bytes match proves
  // the title went to metadata.
  it("embeds the title as PDF metadata", async () => {
    const buf = await renderPdfBuffer("UniqueMetaTitle987", SAMPLE_BLOCKS);
    expect(buf.toString("latin1")).toContain("UniqueMetaTitle987");
  });

  it("renders a long document (~200 blocks) across multiple pages without throwing", async () => {
    const blocks: Block[] = [];
    for (let i = 0; i < 200; i++) {
      if (i % 10 === 0) {
        blocks.push({ type: "heading", level: 2, inline: [{ text: `Section ${i}` }] });
      } else if (i % 3 === 0) {
        blocks.push({
          type: "list",
          ordered: false,
          items: [[{ text: `bullet ${i}a` }], [{ text: `bullet ${i}b`, bold: true }]],
        });
      } else {
        blocks.push({
          type: "paragraph",
          inline: [{ text: `Paragraph ${i}: some representative resume content line.` }],
        });
      }
    }
    const buf = await renderPdfBuffer("Long Resume", blocks);
    expect(buf.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(buf.length).toBeGreaterThan(5_000);
    // Multiple pages: the page tree's /Count must be at least 2.
    expect(buf.toString("latin1")).toMatch(/\/Count ([2-9]|\d{2,})/);
  });
});
