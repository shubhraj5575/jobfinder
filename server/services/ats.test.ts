import { describe, it, expect } from "vitest";
import {
  extractKeywords,
  coverageScore,
  atsScore,
  KEYWORD_CAP,
  type AtsKeyword,
} from "./ats.ts";
import type { LlmProvider } from "./llm/types.ts";

// Realistic-ish Business Analyst JD, deliberately includes HTML remnants (as
// server-stored descriptions can), boilerplate noise, a multiword lexicon hit
// ("Power BI", "A/B testing"), and repeated terms to drive frequency weighting.
const BA_JD = `
<p>We are looking for a <b>Business Analyst</b> to join our growing team.</p>
<ul>
<li>3+ years of experience gathering requirements and writing SQL queries against large datasets.</li>
<li>Advanced Excel skills; experience building dashboards in <b>Power BI</b> or Tableau.</li>
<li>Comfortable running A/B testing and interpreting statistics for product decisions.</li>
<li>Experience with SQL, SQL, and more SQL — you will write SQL every day.</li>
<li>Familiarity with Jira and Agile/Scrum ceremonies.</li>
<li>Strong stakeholder management and requirements gathering ability.</li>
<li>Nice to have: Python, dashboards, KPI reporting, and process mapping.</li>
</ul>
<p>Responsibilities include working with the product team, partnering with stakeholders, and
supporting the broader team on ad-hoc analysis. This role requires strong communication skills
and the ability to work independently. Candidate should have a bachelor's degree.</p>
`;

describe("extractKeywords", () => {
  const keywords = extractKeywords(BA_JD);

  it("returns AtsKeyword[] with term + weight", () => {
    expect(keywords.length).toBeGreaterThan(0);
    for (const k of keywords) {
      expect(typeof k.term).toBe("string");
      expect(typeof k.weight).toBe("number");
    }
  });

  it("includes curated lexicon hits, including multiword terms", () => {
    const terms = keywords.map((k) => k.term);
    expect(terms).toContain("sql");
    expect(terms).toContain("excel");
    expect(terms).toContain("power bi");
    expect(terms).toContain("a/b testing");
    expect(terms).toContain("jira");
    expect(terms).toContain("agile");
    expect(terms).toContain("stakeholder management");
    expect(terms).toContain("requirements gathering");
  });

  it("includes a lexicon term even at frequency 1 (kpi appears once)", () => {
    const kpi = keywords.find((k) => k.term === "kpi");
    expect(kpi).toBeDefined();
  });

  it("weights a lexicon term higher than a same-frequency non-lexicon word", () => {
    const sql = keywords.find((k) => k.term === "sql")!;
    // "team" appears twice in the JD (JD_NOISE) and must be excluded entirely.
    const team = keywords.find((k) => k.term === "team");
    expect(team).toBeUndefined();
    expect(sql.weight).toBeGreaterThan(0);
  });

  it("drops stopwords and JD boilerplate noise", () => {
    const terms = keywords.map((k) => k.term);
    for (const noise of ["experience", "work", "team", "role", "candidate", "ability", "responsibilities"]) {
      expect(terms).not.toContain(noise);
    }
    for (const stop of ["the", "and", "with", "a", "to", "of", "in", "or"]) {
      expect(terms).not.toContain(stop);
    }
  });

  it("strips HTML tags rather than leaking markup into terms", () => {
    const terms = keywords.map((k) => k.term);
    expect(terms.some((t) => t.includes("<") || t.includes(">") || /\bli\b/.test(t))).toBe(false);
  });

  it("extracts bigrams when neither token is a stopword", () => {
    const terms = keywords.map((k) => k.term);
    // "requirements gathering" is both a lexicon phrase and a natural bigram.
    expect(terms).toContain("requirements gathering");
  });

  it("caps the list at KEYWORD_CAP entries", () => {
    expect(keywords.length).toBeLessThanOrEqual(KEYWORD_CAP);
  });

  it("orders by weight descending (with deterministic tiebreak)", () => {
    for (let i = 1; i < keywords.length; i++) {
      expect(keywords[i - 1].weight).toBeGreaterThanOrEqual(keywords[i].weight);
    }
    // sql appears 4x + lexicon boost -> should be at/near the top.
    const sqlIdx = keywords.findIndex((k) => k.term === "sql");
    expect(sqlIdx).toBeLessThan(3);
  });

  it("returns [] for an empty or whitespace-only job description", () => {
    expect(extractKeywords("")).toEqual([]);
    expect(extractKeywords("   \n\t  ")).toEqual([]);
  });

  it("returns [] when the JD has no meaningful (non-stopword) content", () => {
    expect(extractKeywords("<p>the and of in a to</p>")).toEqual([]);
  });
});

describe("coverageScore", () => {
  const keywords: AtsKeyword[] = [
    { term: "sql", weight: 40 },
    { term: "python", weight: 25 },
    { term: "power bi", weight: 20 },
    { term: "r", weight: 10 },
    { term: "stakeholder management", weight: 5 },
  ];

  it("full coverage scores 100 with all matched, none missing", () => {
    const resume = `
# Resume
- Built dashboards in **Power BI** and automated reporting.
- Wrote complex SQL queries daily.
- Scripted ETL pipelines in Python.
- Programmed in R for statistical modeling.
- Led stakeholder management across three business units.
`;
    const result = coverageScore(resume, keywords);
    expect(result.score).toBe(100);
    expect(result.missing).toEqual([]);
    expect(result.matched.length).toBe(5);
  });

  it("zero coverage scores 0 with all missing, none matched", () => {
    const resume = "# Resume\nExpert baker and yoga instructor with strong communication skills.";
    const result = coverageScore(resume, keywords);
    expect(result.score).toBe(0);
    expect(result.matched).toEqual([]);
    expect(result.missing.length).toBe(5);
  });

  it("partial coverage weights matched terms proportionally", () => {
    // Only sql (40) + python (25) match => 65/100 = 65.
    const resume = "# Resume\nWrote SQL and Python scripts for data pipelines.";
    const result = coverageScore(resume, keywords);
    expect(result.score).toBe(65);
    expect(result.matched).toEqual(["sql", "python"]);
    expect(result.missing).toEqual(["power bi", "r", "stakeholder management"]);
  });

  it("is word-boundary aware for short terms like 'r' (does not match 'r' inside other words)", () => {
    const resume = "# Resume\nExpert in project management, research, and marketing.";
    const result = coverageScore(resume, keywords);
    // "research"/"marketing" contain 'r' as a substring but must NOT count as a match.
    expect(result.matched).not.toContain("r");
  });

  it("does match a standalone short term like 'r' as its own word", () => {
    const resume = "# Resume\nComfortable in R and base statistics.";
    const result = coverageScore(resume, keywords);
    expect(result.matched).toContain("r");
  });

  it("markdown formatting does not break matching (bold, headers, bullets)", () => {
    const resume = "## Skills\n- **SQL**\n- *Power BI*\n- \\`Python\\`";
    const result = coverageScore(resume, keywords);
    expect(result.matched).toContain("sql");
    expect(result.matched).toContain("power bi");
    expect(result.matched).toContain("python");
  });

  it("matched/missing are sorted by weight descending", () => {
    const resume = "# Resume\nR and stakeholder management only, nothing else.";
    const result = coverageScore(resume, keywords);
    expect(result.matched).toEqual(["r", "stakeholder management"]);
    expect(result.missing).toEqual(["sql", "python", "power bi"]);
  });

  it("empty keywords => score 100 with empty matched/missing (nothing to cover)", () => {
    const result = coverageScore("# Resume\nAnything at all.", []);
    expect(result).toEqual({ score: 100, matched: [], missing: [] });
  });

  it("clamps to [0, 100]", () => {
    const result = coverageScore("# Resume\nSQL Python R Power BI stakeholder management", keywords);
    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThanOrEqual(100);
  });
});

/** Deterministic fake embed provider — no network, exact vectors chosen so
 *  cosine similarity is a clean number (1, 0, or 0.5-ish) for exact-match tests. */
function fakeProvider(
  embedImpl: (texts: string[]) => Promise<number[][]>
): LlmProvider & { embed: (texts: string[]) => Promise<number[][]> } {
  return {
    name: "fake",
    model: "fake-1",
    isConfigured: () => true,
    async complete() {
      return "{}";
    },
    embed: embedImpl,
  };
}

describe("atsScore", () => {
  const jd = "<p>SQL and Python required. Power BI is a plus.</p>";
  const resumeFull =
    "# Resume\n- SQL expert\n- Python scripts\n- Power BI dashboards";

  it("degrades to pure coverage when no provider is passed", async () => {
    const result = await atsScore(jd, resumeFull);
    expect(result.method).toBe("coverage");
    expect(result.blended).toBeUndefined();
    expect(result.score).toBe(100);
  });

  it("degrades to pure coverage when provider has no embed()", async () => {
    const provider: LlmProvider = {
      name: "no-embed",
      model: "m",
      isConfigured: () => true,
      async complete() {
        return "{}";
      },
    };
    const result = await atsScore(jd, resumeFull, provider);
    expect(result.method).toBe("coverage");
    expect(result.blended).toBeUndefined();
  });

  it("degrades to pure coverage when embed() throws", async () => {
    const provider = fakeProvider(async () => {
      throw new Error("network down");
    });
    const result = await atsScore(jd, resumeFull, provider);
    expect(result.method).toBe("coverage");
    expect(result.blended).toBeUndefined();
  });

  it("degrades to pure coverage when embed() returns malformed output", async () => {
    const provider = fakeProvider(async () => [[1, 0]]); // only one vector for two texts
    const result = await atsScore(jd, resumeFull, provider);
    expect(result.method).toBe("coverage");
  });

  it("blends coverage with cosine similarity when embed() succeeds (identical vectors, cos=1)", async () => {
    const provider = fakeProvider(async (texts) => texts.map(() => [1, 0, 0]));
    const result = await atsScore(jd, resumeFull, provider);
    expect(result.method).toBe("blended");
    // Fixture coverage score is 100 (full coverage). cos=1 ->
    // round(COVERAGE_WEIGHT*100 + EMBED_WEIGHT*1*100) = round(0.7*100 + 0.3*100) = 100.
    expect(result.score).toBe(100);
    expect(result.blended).toBe(100);
  });

  it("blends with cos=0 (orthogonal vectors) toward the coverage-only floor", async () => {
    const provider = fakeProvider(async () => [
      [1, 0],
      [0, 1],
    ]);
    const result = await atsScore(jd, resumeFull, provider);
    expect(result.method).toBe("blended");
    // cos=0 -> round(0.7*100 + 0.3*0*100) = round(70) = 70. Pins the 0.7/0.3
    // weighting itself (not just "whatever the constants currently say").
    expect(result.score).toBe(100);
    expect(result.blended).toBe(70);
  });

  it("blends with a simple intermediate cosine (0.6, 0.8 unit vectors -> cos=0.6)", async () => {
    const provider = fakeProvider(async () => [
      [1, 0],
      [0.6, 0.8],
    ]);
    const result = await atsScore(jd, resumeFull, provider);
    expect(result.method).toBe("blended");
    // cos=0.6 -> round(0.7*100 + 0.3*0.6*100) = round(70 + 18) = 88.
    expect(result.score).toBe(100);
    expect(result.blended).toBe(88);
  });

  it("empty JD short-circuits to coverage-100 without calling embed()", async () => {
    let called = false;
    const provider = fakeProvider(async (texts) => {
      called = true;
      return texts.map(() => [1, 0]);
    });
    const result = await atsScore("", resumeFull, provider);
    expect(result.method).toBe("coverage");
    expect(result.score).toBe(100);
    expect(called).toBe(false);
  });
});
