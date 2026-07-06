import React from "react";
import {
  Document,
  Page,
  Text,
  View,
  StyleSheet,
  renderToBuffer,
} from "@react-pdf/renderer";
import type { Block, InlineRun } from "./markdownModel.ts";

/**
 * ATS-safe PDF layout: single column, standard built-in font (Helvetica — no
 * Font.register, so nothing to fetch from disk/network under Node), no
 * tables/columns/images. Headings are larger bold text; list items render as
 * "• "/"1. " prefixed indented paragraphs — plain enough for ATS parsers.
 */
const styles = StyleSheet.create({
  page: {
    padding: 48,
    fontFamily: "Helvetica",
    fontSize: 11,
    lineHeight: 1.4,
  },
  heading1: {
    fontSize: 15,
    fontFamily: "Helvetica-Bold",
    marginTop: 10,
    marginBottom: 6,
  },
  heading2: {
    fontSize: 13,
    fontFamily: "Helvetica-Bold",
    marginTop: 8,
    marginBottom: 5,
  },
  headingRest: {
    fontSize: 12,
    fontFamily: "Helvetica-Bold",
    marginTop: 6,
    marginBottom: 4,
  },
  paragraph: {
    marginBottom: 6,
  },
  listItem: {
    marginBottom: 3,
    marginLeft: 14,
    flexDirection: "row",
  },
  listBullet: {
    width: 16,
  },
  listText: {
    flex: 1,
  },
});

function headingStyle(level: number) {
  if (level <= 1) return styles.heading1;
  if (level === 2) return styles.heading2;
  return styles.headingRest;
}

/** Render inline runs as sibling <Text> spans carrying bold/italic styling. */
function renderInline(inline: InlineRun[], key: string) {
  return inline.map((run, i) => {
    const fontFamily =
      run.bold && run.italic
        ? "Helvetica-BoldOblique"
        : run.bold
          ? "Helvetica-Bold"
          : run.italic
            ? "Helvetica-Oblique"
            : undefined;
    return React.createElement(
      Text,
      { key: `${key}-${i}`, style: fontFamily ? { fontFamily } : undefined },
      run.text
    );
  });
}

function renderBlock(block: Block, key: string) {
  if (block.type === "heading") {
    return React.createElement(
      Text,
      { key, style: headingStyle(block.level) },
      renderInline(block.inline, `${key}-i`)
    );
  }
  if (block.type === "paragraph") {
    return React.createElement(
      Text,
      { key, style: styles.paragraph },
      renderInline(block.inline, `${key}-i`)
    );
  }
  // list
  return React.createElement(
    View,
    { key },
    block.items.map((item, i) =>
      React.createElement(
        View,
        { key: `${key}-item-${i}`, style: styles.listItem },
        React.createElement(
          Text,
          { style: styles.listBullet },
          block.ordered ? `${i + 1}.` : "•"
        ),
        React.createElement(Text, { style: styles.listText }, renderInline(item, `${key}-item-${i}-i`))
      )
    )
  );
}

/**
 * Render the block model to a single-column, ATS-safe PDF buffer. The title
 * goes to PDF METADATA only (the /Info dict) — the resume markdown already
 * opens with its own `# Name` H1, so rendering the title in the body would
 * double-header the document.
 */
export async function renderPdfBuffer(title: string, blocks: Block[]): Promise<Buffer> {
  const doc = React.createElement(
    Document,
    { title },
    React.createElement(
      Page,
      { size: "LETTER", style: styles.page },
      ...blocks.map((b, i) => renderBlock(b, `b${i}`))
    )
  );
  return renderToBuffer(doc as Parameters<typeof renderToBuffer>[0]);
}
