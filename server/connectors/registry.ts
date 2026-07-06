import type { Connector } from "./types.ts";
import { remotive } from "./remotive.ts";
import { arbeitnow } from "./arbeitnow.ts";
import { adzuna } from "./adzuna.ts";
import { remoteok } from "./remoteok.ts";
import { jobicy } from "./jobicy.ts";
import { workingnomads } from "./workingnomads.ts";
import { themuse } from "./themuse.ts";
import { himalayas } from "./himalayas.ts";
import { weworkremotely } from "./weworkremotely.ts";
import { hackernews } from "./hackernews.ts";
import { watchlist } from "./watchlist.ts";
import { jooble } from "./jooble.ts";

/**
 * Source registry. Add a connector here and it's picked up by refresh, search
 * source filters, and the UI. v1 shipped Remotive + Arbeitnow (keyless) and
 * Adzuna (keyed; skips cleanly when unconfigured). v3 adds five more keyless
 * cross-search sources; cross-source duplicates collapse at read time via
 * merge_key (see services/search.ts).
 */
export const connectors: Connector[] = [
  remotive,
  arbeitnow,
  adzuna,
  remoteok,
  jobicy,
  workingnomads,
  themuse,
  himalayas,
  weworkremotely,
  hackernews,
  jooble,
  watchlist,
];

export function getConnector(name: string): Connector | undefined {
  return connectors.find((c) => c.name === name);
}
