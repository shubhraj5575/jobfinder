import { Router } from "express";
import { eq, desc } from "drizzle-orm";
import { getDb } from "../db/index.ts";
import { savedSearches } from "../db/schema.ts";

export const savedSearchesRouter = Router();

// GET /api/saved-searches — list persisted searches (most recent first).
savedSearchesRouter.get("/saved-searches", (_req, res) => {
  const { db } = getDb();
  const rows = db.select().from(savedSearches).orderBy(desc(savedSearches.createdAt)).all();
  res.json(rows);
});

// POST /api/saved-searches { name, query } — persist a search.
savedSearchesRouter.post("/saved-searches", (req, res) => {
  const { db } = getDb();
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  if (!name) return res.status(400).json({ error: "name required" });
  const query = req.body?.query && typeof req.body.query === "object" ? req.body.query : {};
  const row = db
    .insert(savedSearches)
    .values({ name, query, createdAt: new Date().toISOString() })
    .returning()
    .get();
  res.status(201).json(row);
});

// DELETE /api/saved-searches/:id
savedSearchesRouter.delete("/saved-searches/:id", (req, res) => {
  const { db } = getDb();
  const id = Number(req.params.id);
  const removed = db.delete(savedSearches).where(eq(savedSearches.id, id)).returning().get();
  if (!removed) return res.status(404).json({ error: "Saved search not found" });
  res.json({ ok: true });
});
