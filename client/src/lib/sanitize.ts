import DOMPurify from "dompurify";

/** Sanitize source HTML for safe rendering in the drawer. */
export function cleanHtml(html: string | null): string {
  if (!html) return "";
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      "p", "br", "b", "strong", "i", "em", "u", "ul", "ol", "li",
      "h1", "h2", "h3", "h4", "a", "blockquote", "code", "pre", "span", "div",
    ],
    ALLOWED_ATTR: ["href", "target", "rel"],
  });
}

/** Strip all tags to a plain-text snippet for list cards. */
export function toText(html: string | null, max = 180): string {
  if (!html) return "";
  const text = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? text.slice(0, max).trimEnd() + "…" : text;
}
