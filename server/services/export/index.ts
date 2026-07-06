import { eq } from "drizzle-orm";
import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { join, resolve } from "node:path";
import type { DbBundle } from "../../db/index.ts";
import { jobs, tailoredDocs } from "../../db/schema.ts";
import { normalizeText } from "../../connectors/normalize.ts";
import { parseMarkdownBlocks } from "./markdownModel.ts";
import { renderPdfBuffer } from "./pdf.ts";
import { renderDocxBuffer } from "./docx.ts";

export type ExportKind = "resume-pdf" | "resume-docx" | "cover-letter-pdf";

/** Unknown docId. Route layer maps this to 404. */
export class ExportNotFoundError extends Error {
  constructor(docId: number) {
    super(`Tailored doc ${docId} not found`);
    this.name = "ExportNotFoundError";
  }
}

/** Requested export is impossible for this row (e.g. no cover letter markdown
 *  yet). Route layer maps this to a 4xx, distinct from a render crash. */
export class ExportValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportValidationError";
  }
}

export interface ExportResult {
  buffer: Buffer;
  filePath: string;
  filename: string;
  contentType: string;
}

const CONTENT_TYPES: Record<ExportKind, string> = {
  "resume-pdf": "application/pdf",
  "resume-docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "cover-letter-pdf": "application/pdf",
};

const EXTENSIONS: Record<ExportKind, string> = {
  "resume-pdf": "pdf",
  "resume-docx": "docx",
  "cover-letter-pdf": "pdf",
};

/** Base name (without extension) used for both the friendly download name and
 *  the cache key prefix, e.g. "resume-acme-corp". */
function baseNameFor(kind: ExportKind): "resume" | "cover-letter" {
  return kind === "cover-letter-pdf" ? "cover-letter" : "resume";
}

/** Slugify a company name for use in a filename: lowercase, hyphen-separated. */
function slugify(s: string): string {
  const normalized = normalizeText(s);
  return normalized ? normalized.replace(/\s+/g, "-") : "company";
}

/** Cache directory, always ABSOLUTE (resolved against cwd) — the returned
 *  filePath is consumed by the P4 auto-apply worker, possibly from another cwd. */
function exportDir(): string {
  return resolve(process.env.EXPORT_DIR || join("data", "exports"));
}

/**
 * Shared generator for tailored-doc exports. Used by the download routes and
 * (later) the P4 auto-apply worker, which needs a real file on disk to
 * upload. Reads the tailoredDocs row (joined with jobs for company/title),
 * renders the requested kind, and caches the result to EXPORT_DIR keyed by
 * `{docId}-{kind}.{ext}`. tailoredDocs rows are immutable once written, so the
 * cache never needs to invalidate — a cache hit always reads straight from
 * disk without touching the renderer.
 */
export async function exportTailoredDoc(
  bundle: DbBundle,
  docId: number,
  kind: ExportKind
): Promise<ExportResult> {
  const { db } = bundle;

  const row = await db
    .select({
      id: tailoredDocs.id,
      resumeMarkdown: tailoredDocs.resumeMarkdown,
      coverLetterMarkdown: tailoredDocs.coverLetterMarkdown,
      company: jobs.company,
      title: jobs.title,
    })
    .from(tailoredDocs)
    .innerJoin(jobs, eq(tailoredDocs.jobId, jobs.id))
    .where(eq(tailoredDocs.id, docId))
    .get();

  if (!row) throw new ExportNotFoundError(docId);

  const isCoverLetter = kind === "cover-letter-pdf";
  const markdown = isCoverLetter ? row.coverLetterMarkdown : row.resumeMarkdown;
  if (!markdown) {
    throw new ExportValidationError(
      isCoverLetter
        ? `Tailored doc ${docId} has no cover letter markdown`
        : `Tailored doc ${docId} has no resume markdown`
    );
  }

  const dir = exportDir();
  const ext = EXTENSIONS[kind];
  const cacheKey = `${docId}-${kind}.${ext}`;
  const filePath = join(dir, cacheKey);

  const base = baseNameFor(kind);
  const filename = `${base}-${slugify(row.company)}-${docId}.${ext}`;
  const contentType = CONTENT_TYPES[kind];

  if (existsSync(filePath)) {
    return { buffer: readFileSync(filePath), filePath, filename, contentType };
  }

  const blocks = parseMarkdownBlocks(markdown);
  const docTitle = isCoverLetter ? `Cover Letter — ${row.title}` : `Resume — ${row.title}`;
  const buffer =
    ext === "docx" ? await renderDocxBuffer(docTitle, blocks) : await renderPdfBuffer(docTitle, blocks);

  // Atomic cache write: temp file + rename (same dir, same filesystem) so a
  // crash mid-write can never leave a torn file that cache hits serve forever.
  mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmpPath, buffer);
  renameSync(tmpPath, filePath);

  return { buffer, filePath, filename, contentType };
}
