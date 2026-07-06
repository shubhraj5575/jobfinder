import { describe, it, expect, beforeEach } from "vitest";
import { createDb, type DbBundle } from "../db/index.ts";
import { jobs } from "../db/schema.ts";
import { INDIA_LOCATION_PATTERNS, isIndiaLocation, indiaLocationSql } from "./geo.ts";

/** Locations the matcher MUST accept (cities, regions, anchored "india"). */
const ACCEPT: string[] = [
  "Bengaluru, India",
  "Bengaluru",
  "Mumbai",
  "Remote - India",
  "India",
  "Pune, Maharashtra, India",
  "Gurgaon",
  "Hyderabad, Telangana",
  "Delhi NCR",
  "(India) Remote",
  "INDIA", // uppercase — pins the lower() path in both JS and SQL
];

/** Lookalikes the matcher MUST reject — "india" without a word boundary,
 *  plus "ncr"-substring traps that pinned the removal of the "ncr" pattern. */
const REJECT: (string | null)[] = [
  "Indianapolis, IN",
  "Indiana, USA",
  null,
  "",
  "London, UK",
  "Remote - US only",
  "Concrete, WA", // contains "ncr" — why "ncr" is not a city pattern
  "Bancroft, IA", // contains "ncr" — why "ncr" is not a city pattern
];

describe("isIndiaLocation (JS matcher)", () => {
  it("accepts Indian cities and anchored 'india' in any position", () => {
    for (const loc of ACCEPT) {
      expect(isIndiaLocation(loc), `should accept: ${loc}`).toBe(true);
    }
  });

  it("rejects Indianapolis/Indiana lookalikes, null, empty and non-India places", () => {
    for (const loc of REJECT) {
      expect(isIndiaLocation(loc), `should reject: ${loc}`).toBe(false);
    }
  });

  it("is case-insensitive", () => {
    expect(isIndiaLocation("BENGALURU, INDIA")).toBe(true);
    expect(isIndiaLocation("iNdIa")).toBe(true);
    expect(isIndiaLocation("INDIANAPOLIS, IN")).toBe(false);
  });

  it("keeps the anchored word 'india' out of the plain-substring city list", () => {
    // "india" as a bare substring would match "indianapolis" — it must only
    // ever be matched with word anchoring, never via INDIA_LOCATION_PATTERNS.
    expect(INDIA_LOCATION_PATTERNS).not.toContain("india");
    for (const p of INDIA_LOCATION_PATTERNS) {
      expect("indianapolis".includes(p), `city pattern too loose: ${p}`).toBe(false);
    }
  });
});

describe("indiaLocationSql (SQL mirror)", () => {
  let bundle: DbBundle;
  beforeEach(async () => {
    bundle = await createDb(":memory:");
  });

  async function seedLocation(location: string | null): Promise<number> {
    const row = await bundle.db
      .insert(jobs)
      .values({
        source: "test",
        sourceId: String(Math.random()),
        title: "Data Analyst",
        company: "Acme",
        location,
        remote: false,
        url: `https://x/${Math.random()}`,
        fetchedAt: "2026-07-06T00:00:00.000Z",
        dedupKey: `k${Math.random()}`,
      })
      .returning()
      .get();
    return row.id;
  }

  it("matches exactly the same accept/reject set as the JS matcher", async () => {
    const acceptIds = new Set<number>();
    for (const loc of ACCEPT) acceptIds.add(await seedLocation(loc));
    for (const loc of REJECT) await seedLocation(loc);

    const res = await bundle.client.execute(
      `SELECT id FROM jobs WHERE ${indiaLocationSql("location")}`
    );
    expect(new Set(res.rows.map((r) => Number(r.id)))).toEqual(acceptIds);
  });

  it("produces a parenthesized clause usable inside a larger WHERE", async () => {
    const frag = indiaLocationSql("location");
    expect(frag.startsWith("(")).toBe(true);
    expect(frag.endsWith(")")).toBe(true);

    const inIndia = await seedLocation("Chennai, India");
    await seedLocation("Berlin, Germany");
    const res = await bundle.client.execute(
      `SELECT id FROM jobs WHERE remote = 0 AND ${frag}`
    );
    expect(res.rows.map((r) => Number(r.id))).toEqual([inIndia]);
  });
});
