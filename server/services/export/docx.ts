import { Document, Packer, Paragraph, TextRun, HeadingLevel } from "docx";
import type { Block, InlineRun } from "./markdownModel.ts";

/**
 * ATS-safe DOCX layout mirroring pdf.ts: single column, standard heading
 * styles, list items as bulleted/numbered paragraphs. No tables/columns/images.
 */
const HEADING_LEVELS = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
];

function headingLevelFor(level: number) {
  const idx = Math.min(Math.max(level, 1), HEADING_LEVELS.length) - 1;
  return HEADING_LEVELS[idx];
}

function toTextRuns(inline: InlineRun[]): TextRun[] {
  if (inline.length === 0) return [new TextRun("")];
  return inline.map(
    (run) => new TextRun({ text: run.text, bold: run.bold, italics: run.italic })
  );
}

/**
 * Convert one block to one-or-more Paragraphs. Numbered lists are rendered as
 * plain "N. " prefixed paragraphs rather than DOCX's auto-numbering feature —
 * simpler and just as ATS-safe (no numbering-part wiring needed).
 */
function blockToParagraphs(block: Block): Paragraph[] {
  if (block.type === "heading") {
    return [
      new Paragraph({
        heading: headingLevelFor(block.level),
        children: toTextRuns(block.inline),
      }),
    ];
  }
  if (block.type === "paragraph") {
    return [new Paragraph({ children: toTextRuns(block.inline) })];
  }
  // list
  return block.items.map((item, i) => {
    if (block.ordered) {
      const runs = toTextRuns(item);
      runs.unshift(new TextRun(`${i + 1}. `));
      return new Paragraph({ children: runs });
    }
    return new Paragraph({ children: toTextRuns(item), bullet: { level: 0 } });
  });
}

/** Render the block model to a single-column, ATS-safe DOCX buffer. */
export async function renderDocxBuffer(title: string, blocks: Block[]): Promise<Buffer> {
  const children: Paragraph[] = [
    new Paragraph({ children: [new TextRun({ text: title, bold: true, size: 32 })] }),
  ];
  for (const block of blocks) {
    children.push(...blockToParagraphs(block));
  }
  const doc = new Document({ sections: [{ children }] });
  return Packer.toBuffer(doc);
}
