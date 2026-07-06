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
});
