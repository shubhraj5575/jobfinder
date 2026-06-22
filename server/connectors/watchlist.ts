import type { Connector, NormalizedJob } from "./types.ts";
import { getDb } from "../db/index.ts";
import { watchlistCompanies } from "../db/schema.ts";
import { fetchGreenhouse } from "./boards/greenhouse.ts";
import { fetchAshby } from "./boards/ashby.ts";
import { fetchLever } from "./boards/lever.ts";

export type BoardType = "greenhouse" | "lever" | "ashby";

/** Fetch every open role for one company board. Throws on a bad slug / network error. */
export type BoardFetcher = (slug: string, label?: string) => Promise<NormalizedJob[]>;

export type BoardFetchers = Record<BoardType, BoardFetcher>;

export interface WatchlistRow {
  boardType: BoardType;
  slug: string;
  label: string | null;
}

/** The real board fetchers, keyed by board_type. Exported so routes can validate slugs. */
export const BOARD_FETCHERS: BoardFetchers = {
  greenhouse: fetchGreenhouse,
  ashby: fetchAshby,
  lever: fetchLever,
};

/**
 * Fetch every watched company board and concatenate the results. Each board is
 * isolated: a bad slug or a down ATS logs a warning and is skipped rather than
 * aborting the rest. Pure w.r.t. I/O injection — pass fake `fetchers` in tests.
 */
export async function fetchWatchlist(
  rows: WatchlistRow[],
  fetchers: BoardFetchers = BOARD_FETCHERS
): Promise<NormalizedJob[]> {
  const out: NormalizedJob[] = [];
  for (const row of rows) {
    const fetcher = fetchers[row.boardType];
    if (!fetcher) continue; // unknown board type — skip
    try {
      out.push(...(await fetcher(row.slug, row.label ?? undefined)));
    } catch (err) {
      console.warn(
        `[watchlist] ${row.boardType}/${row.slug} failed: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }
  return out;
}

/** Read the watchlist rows from the shared DB. */
export async function listWatchlist(): Promise<WatchlistRow[]> {
  return (await getDb()
    .db.select({
      boardType: watchlistCompanies.boardType,
      slug: watchlistCompanies.slug,
      label: watchlistCompanies.label,
    })
    .from(watchlistCompanies)
    .all()) as WatchlistRow[];
}

/**
 * Watchlist connector — pulls jobs directly from company ATS boards the user is
 * following (Greenhouse / Ashby / Lever). Always enabled (the DB read is async,
 * so it can't gate synchronously); an empty watchlist just fetches nothing.
 */
export const watchlist: Connector = {
  name: "watchlist",
  label: "Watchlist (company boards)",
  enabled: () => true,
  fetch: async () => fetchWatchlist(await listWatchlist()),
};
