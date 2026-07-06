import { describe, it, expect } from "vitest";
import { renderDocxBuffer } from "./docx.ts";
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

describe("renderDocxBuffer", () => {
  it("produces a buffer starting with the PK zip magic bytes", async () => {
    const buf = await renderDocxBuffer("Jane Doe Resume", SAMPLE_BLOCKS);
    expect(buf.subarray(0, 2).toString("latin1")).toBe("PK");
  });

  it("produces a non-trivial buffer length", async () => {
    const buf = await renderDocxBuffer("Jane Doe Resume", SAMPLE_BLOCKS);
    expect(buf.length).toBeGreaterThan(500);
  });

  it("handles an empty block list without throwing", async () => {
    const buf = await renderDocxBuffer("Empty Doc", []);
    expect(buf.subarray(0, 2).toString("latin1")).toBe("PK");
  });
});
