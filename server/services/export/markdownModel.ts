import { marked, type Token, type Tokens } from "marked";

/**
 * Intermediate representation between the tailoring LLM's markdown output and
 * the PDF/DOCX renderers. Deliberately small: only what the LLM actually
 * emits (headings, paragraphs, bullet/numbered lists, bold/italic inline
 * runs) needs first-class modelling. Anything else (blockquote, code block,
 * table, html, hr, ...) degrades to a plain-text Paragraph so the renderers
 * never have to special-case markdown they weren't built for.
 */
export interface InlineRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
}

export interface Heading {
  type: "heading";
  level: number;
  inline: InlineRun[];
}

export interface Paragraph {
  type: "paragraph";
  inline: InlineRun[];
}

export interface ListBlock {
  type: "list";
  ordered: boolean;
  items: InlineRun[][];
}

export type Block = Heading | Paragraph | ListBlock;

/**
 * Flatten a marked inline-token tree into InlineRun leaves, threading
 * bold/italic flags down through nesting (e.g. `___x___` is em > strong >
 * text — both flags must land on the leaf run).
 */
function flattenInline(
  tokens: Token[] | undefined,
  bold: boolean,
  italic: boolean
): InlineRun[] {
  if (!tokens || tokens.length === 0) return [];
  const runs: InlineRun[] = [];

  const pushLeaf = (text: string) => {
    if (text === "") return;
    const run: InlineRun = { text };
    if (bold) run.bold = true;
    if (italic) run.italic = true;
    runs.push(run);
  };

  for (const tok of tokens) {
    switch (tok.type) {
      case "text": {
        const t = tok as Tokens.Text;
        // A "text" token with nested `.tokens` (e.g. inside a list item) means
        // descend further; a leaf text token has no `.tokens` and carries `.text`.
        if (t.tokens && t.tokens.length) {
          runs.push(...flattenInline(t.tokens, bold, italic));
        } else {
          pushLeaf(t.text);
        }
        break;
      }
      case "paragraph": {
        // LOOSE list items (blank lines between items) wrap their content in
        // paragraph tokens — recurse so bold/italic parse instead of leaking
        // literal ** from the un-parsed fallback. Consecutive paragraphs in
        // one item are joined with a single space.
        if (runs.length) pushLeaf(" ");
        runs.push(...flattenInline((tok as Tokens.Paragraph).tokens, bold, italic));
        break;
      }
      case "strong":
        runs.push(...flattenInline((tok as Tokens.Strong).tokens, true, italic));
        break;
      case "em":
        runs.push(...flattenInline((tok as Tokens.Em).tokens, bold, true));
        break;
      case "codespan":
        pushLeaf((tok as Tokens.Codespan).text);
        break;
      case "link": {
        const link = tok as Tokens.Link;
        const label = flattenInline(link.tokens, bold, italic)
          .map((r) => r.text)
          .join("");
        pushLeaf(`${label || link.href} (${link.href})`);
        break;
      }
      case "br":
        pushLeaf(" ");
        break;
      case "space":
        // Blank-line separator between paragraphs of a loose list item; the
        // paragraph case above already joins with a space — drop the raw \n\n.
        break;
      case "escape":
        pushLeaf((tok as Tokens.Escape).text);
        break;
      default: {
        // Unknown inline token: degrade to its plain text/raw.
        const anyTok = tok as { text?: string; raw?: string };
        pushLeaf(anyTok.text ?? anyTok.raw ?? "");
      }
    }
  }
  return runs;
}

function inlineFromRaw(text: string): InlineRun[] {
  const trimmed = text.trim();
  return trimmed ? [{ text: trimmed }] : [];
}

/**
 * Flatten a marked list token into item rows. Nested lists inside an item
 * (a `list` token among the item's tokens) are flattened to SIBLING items of
 * the parent — single-column ATS-safe output has no sub-bullet notion, and
 * degrading them via the raw fallback would leak literal "- " markers.
 */
function listItemsFrom(list: Tokens.List): InlineRun[][] {
  const items: InlineRun[][] = [];
  for (const item of list.items) {
    const own: Token[] = [];
    const nested: Tokens.List[] = [];
    for (const t of item.tokens ?? []) {
      if (t.type === "list") nested.push(t as Tokens.List);
      else own.push(t);
    }
    const runs = flattenInline(own, false, false);
    if (runs.length) items.push(runs);
    for (const n of nested) items.push(...listItemsFrom(n));
  }
  return items;
}

/** Parse a markdown string into the intermediate Block model. Pure function. */
export function parseMarkdownBlocks(md: string): Block[] {
  if (!md || !md.trim()) return [];

  const tokens = marked.lexer(md);
  const blocks: Block[] = [];

  for (const tok of tokens) {
    switch (tok.type) {
      case "heading": {
        const h = tok as Tokens.Heading;
        blocks.push({
          type: "heading",
          level: h.depth,
          inline: flattenInline(h.tokens, false, false),
        });
        break;
      }
      case "paragraph": {
        const p = tok as Tokens.Paragraph;
        blocks.push({ type: "paragraph", inline: flattenInline(p.tokens, false, false) });
        break;
      }
      case "list": {
        const l = tok as Tokens.List;
        blocks.push({
          type: "list",
          ordered: l.ordered,
          items: listItemsFrom(l),
        });
        break;
      }
      case "space":
      case "hr":
        // Deliberately dropped: no useful content to render.
        break;
      default: {
        // Unknown/unhandled block token (blockquote, code, table, html, ...):
        // degrade to a plain-text paragraph so nothing silently disappears.
        const anyTok = tok as { text?: string; raw?: string };
        const inline = inlineFromRaw(anyTok.text ?? anyTok.raw ?? "");
        if (inline.length) blocks.push({ type: "paragraph", inline });
      }
    }
  }

  return blocks;
}
