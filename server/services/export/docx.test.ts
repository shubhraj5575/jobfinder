import { describe, it, expect } from "vitest";
import { Packer } from "docx";
import { renderDocxBuffer, buildDocxDocument } from "./docx.ts";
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

  // The title belongs in the DOCX core properties (docProps/core.xml), NOT
  // rendered as a body paragraph above the resume's own H1. Packer.compiler
  // is typed private but is the only seam that exposes the XML parts before
  // zipping — cast with an explicit shape, test-only.
  it("puts the title in core properties, not the document body", async () => {
    const doc = buildDocxDocument("UniqueMetaTitle987", SAMPLE_BLOCKS);
    const packer = Packer as unknown as {
      compiler: {
        compile(d: unknown): {
          files: Record<string, { async(type: "string"): Promise<string> }>;
        };
      };
    };
    const zip = packer.compiler.compile(doc);
    const core = await zip.files["docProps/core.xml"].async("string");
    const body = await zip.files["word/document.xml"].async("string");
    expect(core).toContain("UniqueMetaTitle987");
    expect(body).not.toContain("UniqueMetaTitle987");
    // Block content still renders in the body.
    expect(body).toContain("business analyst");
  });
});
