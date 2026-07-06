import { Router, type Response } from "express";
import { getDb } from "../db/index.ts";
import {
  exportTailoredDoc,
  ExportNotFoundError,
  ExportValidationError,
  type ExportKind,
} from "../services/export/index.ts";

export const exportsRouter = Router();

async function handleExport(docId: number, kind: ExportKind, res: Response) {
  if (!Number.isInteger(docId)) return res.status(404).json({ error: "Tailored doc not found" });
  try {
    const result = await exportTailoredDoc(getDb(), docId, kind);
    res.setHeader("Content-Type", result.contentType);
    res.setHeader("Content-Disposition", `attachment; filename="${result.filename}"`);
    res.send(result.buffer);
  } catch (e) {
    if (e instanceof ExportNotFoundError) return res.status(404).json({ error: e.message });
    if (e instanceof ExportValidationError) return res.status(400).json({ error: e.message });
    throw e;
  }
}

// GET /api/tailored/:docId/resume.pdf
exportsRouter.get("/tailored/:docId/resume.pdf", async (req, res) => {
  await handleExport(Number(req.params.docId), "resume-pdf", res);
});

// GET /api/tailored/:docId/resume.docx
exportsRouter.get("/tailored/:docId/resume.docx", async (req, res) => {
  await handleExport(Number(req.params.docId), "resume-docx", res);
});

// GET /api/tailored/:docId/cover-letter.pdf
exportsRouter.get("/tailored/:docId/cover-letter.pdf", async (req, res) => {
  await handleExport(Number(req.params.docId), "cover-letter-pdf", res);
});
