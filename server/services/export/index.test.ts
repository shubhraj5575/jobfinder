import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, isAbsolute, resolve } from "node:path";
import { createDb, type DbBundle } from "../../db/index.ts";
import { jobs, tailoredDocs } from "../../db/schema.ts";
import { exportTailoredDoc, ExportNotFoundError, ExportValidationError } from "./index.ts";

const NOW = "2026-07-06T00:00:00.000Z";

async function seedJob(db: DbBundle["db"]): Promise<number> {
  return (
    await db
      .insert(jobs)
      .values({
        source: "indeed",
        sourceId: "j1",
        title: "Business Analyst",
        company: "Acme Corp",
        location: "Remote",
        url: "https://x/j1",
        description: null,
        fetchedAt: NOW,
        dedupKey: "k1",
        mergeKey: "m1",
      })
      .returning()
      .get()
  ).id;
}

async function seedTailoredDoc(
  db: DbBundle["db"],
  jobId: number,
  opts: { coverLetterMarkdown?: string | null } = {}
): Promise<number> {
  return (
    await db
      .insert(tailoredDocs)
      .values({
        jobId,
        resumeMarkdown: "# Jane Doe\n\nExperienced **analyst**.\n\n- SQL\n- Tableau",
        coverLetterMarkdown:
          opts.coverLetterMarkdown === undefined
            ? "Dear Acme,\n\nI am a great fit."
            : opts.coverLetterMarkdown,
        matchScore: 80,
        createdAt: NOW,
        atsScore: 90,
        atsMatched: ["sql"],
        atsMissing: [],
      })
      .returning()
      .get()
  ).id;
}

let bundle: DbBundle;
let tmpDir: string;
let savedExportDir: string | undefined;

beforeEach(async () => {
  bundle = await createDb(":memory:");
  tmpDir = mkdtempSync(join(tmpdir(), "jobfinder-export-test-"));
  savedExportDir = process.env.EXPORT_DIR;
  process.env.EXPORT_DIR = tmpDir;
});

afterEach(() => {
  if (savedExportDir === undefined) delete process.env.EXPORT_DIR;
  else process.env.EXPORT_DIR = savedExportDir;
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("exportTailoredDoc", () => {
  it("renders a resume PDF with a friendly filename and content type", async () => {
    const jobId = await seedJob(bundle.db);
    const docId = await seedTailoredDoc(bundle.db, jobId);

    const result = await exportTailoredDoc(bundle, docId, "resume-pdf");

    expect(result.filename).toBe(`resume-acme-corp-${docId}.pdf`);
    expect(result.contentType).toBe("application/pdf");
    expect(result.buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
    expect(result.filePath).toBe(join(tmpDir, `${docId}-resume-pdf.pdf`));
  });

  it("renders a resume DOCX with a friendly filename and content type", async () => {
    const jobId = await seedJob(bundle.db);
    const docId = await seedTailoredDoc(bundle.db, jobId);

    const result = await exportTailoredDoc(bundle, docId, "resume-docx");

    expect(result.filename).toBe(`resume-acme-corp-${docId}.docx`);
    expect(result.contentType).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    expect(result.buffer.subarray(0, 2).toString("latin1")).toBe("PK");
  });

  it("renders a cover-letter PDF with a friendly filename", async () => {
    const jobId = await seedJob(bundle.db);
    const docId = await seedTailoredDoc(bundle.db, jobId);

    const result = await exportTailoredDoc(bundle, docId, "cover-letter-pdf");

    expect(result.filename).toBe(`cover-letter-acme-corp-${docId}.pdf`);
    expect(result.contentType).toBe("application/pdf");
    expect(result.buffer.subarray(0, 4).toString("latin1")).toBe("%PDF");
  });

  it("throws ExportNotFoundError for an unknown docId", async () => {
    await expect(exportTailoredDoc(bundle, 999999, "resume-pdf")).rejects.toThrow(
      ExportNotFoundError
    );
  });

  it("throws ExportValidationError for cover-letter kind when coverLetterMarkdown is missing", async () => {
    const jobId = await seedJob(bundle.db);
    const docId = await seedTailoredDoc(bundle.db, jobId, { coverLetterMarkdown: null });

    await expect(exportTailoredDoc(bundle, docId, "cover-letter-pdf")).rejects.toThrow(
      ExportValidationError
    );
  });

  it("caches the render to EXPORT_DIR and serves the cached bytes on a second call", async () => {
    const jobId = await seedJob(bundle.db);
    const docId = await seedTailoredDoc(bundle.db, jobId);

    const first = await exportTailoredDoc(bundle, docId, "resume-pdf");
    expect(existsSync(first.filePath)).toBe(true);

    // Overwrite the cache file with sentinel bytes distinguishable from a real
    // render. If the second call re-renders, it will NOT return these bytes.
    const sentinel = Buffer.from("SENTINEL-CACHE-HIT");
    writeFileSync(first.filePath, sentinel);

    const second = await exportTailoredDoc(bundle, docId, "resume-pdf");
    expect(second.buffer.equals(sentinel)).toBe(true);
    expect(readFileSync(second.filePath).equals(sentinel)).toBe(true);
  });

  it("respects the EXPORT_DIR env override for the cache location", async () => {
    const jobId = await seedJob(bundle.db);
    const docId = await seedTailoredDoc(bundle.db, jobId);
    const customDir = mkdtempSync(join(tmpdir(), "jobfinder-export-custom-"));
    process.env.EXPORT_DIR = customDir;

    const result = await exportTailoredDoc(bundle, docId, "resume-docx");

    expect(result.filePath).toBe(join(customDir, `${docId}-resume-docx.docx`));
    expect(existsSync(result.filePath)).toBe(true);
    rmSync(customDir, { recursive: true, force: true });
  });

  // The P4 auto-apply worker consumes filePath from a different cwd — it must
  // always be absolute, even when EXPORT_DIR is a relative path.
  it("returns an ABSOLUTE filePath even when EXPORT_DIR is relative", async () => {
    const jobId = await seedJob(bundle.db);
    const docId = await seedTailoredDoc(bundle.db, jobId);
    const relDir = `jobfinder-relative-export-test-${process.pid}`;
    process.env.EXPORT_DIR = relDir;

    try {
      const result = await exportTailoredDoc(bundle, docId, "resume-pdf");
      expect(isAbsolute(result.filePath)).toBe(true);
      expect(result.filePath).toBe(resolve(relDir, `${docId}-resume-pdf.pdf`));
      expect(existsSync(result.filePath)).toBe(true);
    } finally {
      rmSync(resolve(relDir), { recursive: true, force: true });
    }
  });

  it("returns an absolute filePath for the tmp-dir override too", async () => {
    const jobId = await seedJob(bundle.db);
    const docId = await seedTailoredDoc(bundle.db, jobId);

    const result = await exportTailoredDoc(bundle, docId, "cover-letter-pdf");

    expect(isAbsolute(result.filePath)).toBe(true);
  });
});
