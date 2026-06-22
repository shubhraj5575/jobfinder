import { Router } from "express";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.ts";
import { watchlistCompanies } from "../db/schema.ts";
import { BOARD_FETCHERS, type BoardType } from "../connectors/watchlist.ts";

export const watchlistRouter = Router();

const BOARD_TYPES = Object.keys(BOARD_FETCHERS) as BoardType[];

// GET /api/watchlist — list followed company boards.
watchlistRouter.get("/watchlist", async (_req, res) => {
  const { db } = getDb();
  const rows = await db.select().from(watchlistCompanies).all();
  res.json(rows);
});

// POST /api/watchlist { boardType, slug, label } — validate the slug with a live
// test fetch, then persist. A valid board with zero current openings is accepted.
watchlistRouter.post("/watchlist", async (req, res) => {
  const { db } = getDb();
  const boardType = String(req.body?.boardType || "") as BoardType;
  const slug = typeof req.body?.slug === "string" ? req.body.slug.trim() : "";
  const label =
    typeof req.body?.label === "string" && req.body.label.trim()
      ? req.body.label.trim()
      : null;

  if (!BOARD_TYPES.includes(boardType)) {
    return res.status(400).json({ error: `boardType must be one of: ${BOARD_TYPES.join(", ")}` });
  }
  if (!slug) return res.status(400).json({ error: "slug required" });

  const existing = await db
    .select()
    .from(watchlistCompanies)
    .where(and(eq(watchlistCompanies.boardType, boardType), eq(watchlistCompanies.slug, slug)))
    .get();
  if (existing) return res.status(200).json(existing);

  // Validate the slug by actually fetching the board; a bad slug throws.
  let jobCount: number;
  try {
    const jobs = await BOARD_FETCHERS[boardType](slug, label ?? undefined);
    jobCount = jobs.length;
  } catch (err) {
    return res.status(400).json({
      error: `Could not fetch ${boardType} board "${slug}": ${
        err instanceof Error ? err.message : String(err)
      }`,
    });
  }

  const row = await db
    .insert(watchlistCompanies)
    .values({ boardType, slug, label })
    .returning()
    .get();
  res.status(201).json({ ...row, jobCount });
});

// DELETE /api/watchlist/:id
watchlistRouter.delete("/watchlist/:id", async (req, res) => {
  const { db } = getDb();
  const id = Number(req.params.id);
  const removed = await db
    .delete(watchlistCompanies)
    .where(eq(watchlistCompanies.id, id))
    .returning()
    .get();
  if (!removed) return res.status(404).json({ error: "Watchlist entry not found" });
  res.json({ ok: true });
});
