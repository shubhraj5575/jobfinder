import { describe, it, expect } from "vitest";
import { parseHnComment, type HnComment } from "./hackernews.ts";

// ---------------------------------------------------------------------------
// Fixtures — hand-built from real Algolia API responses (June 2026 thread)
// The HTML uses HN's entity encoding: &#x2F; for /, &#x27; for ', &amp; for &
// ---------------------------------------------------------------------------

/** Well-formed comment: pipe-separated header, URL in <a href> with entity-encoded slashes */
const WELL_FORMED_WITH_URL: HnComment = {
  id: 48357734,
  author: "justin_sdx",
  text: "SmarterDx | 150-250k+ + equity + benefits | Remote (US only) | Multiple roles | <a href=\"https:&#x2F;&#x2F;smarterdx.com&#x2F;careers\" rel=\"nofollow\">https:&#x2F;&#x2F;smarterdx.com&#x2F;careers</a><p>SmarterDx builds clinical AI for one of healthcare&#x27;s most broken systems: how hospitals get paid for the care they actually deliver.",
  created_at: "2026-06-01T15:01:03Z",
  created_at_i: 1748786463,
};

/** Well-formed with <i>-wrapped first line and entity-encoded URL */
const WELL_FORMED_ITALIC: HnComment = {
  id: 48357745,
  author: "safidev",
  text: "<i>Safi | Product Engineer | London HQ or Remote (within ±2 hrs of London) | Full-time | £110,000–£160,000 + equity | <a href=\"https:&#x2F;&#x2F;www.safi.co\" rel=\"nofollow\">https:&#x2F;&#x2F;www.safi.co</a></i><p>We&#x27;re hiring for a Senior&#x2F;Staff level Product Engineer.",
  created_at: "2026-06-01T15:01:15Z",
  created_at_i: 1748786475,
};

/** Well-formed, no external URL — should fall back to HN permalink */
const WELL_FORMED_NO_URL: HnComment = {
  id: 48357732,
  author: "glacambre",
  text: "Adacore | Software Engineers | Full-time | Remote or On-Site<p>Adacore is the maintainer of GNAT, GCC&#x27;s Ada frontend.",
  created_at: "2026-06-01T15:01:21Z",
  created_at_i: 1748786481,
};

/** Null/deleted comment — text is null */
const DELETED_COMMENT: HnComment = {
  id: 48357999,
  author: null,
  text: null,
  created_at: "2026-06-01T15:02:00Z",
  created_at_i: 1748786520,
};

/** No pipe in first line (prose post) */
const NO_PIPE_PROSE: HnComment = {
  id: 48357742,
  author: "someuser",
  text: "Hey HN! Air Space Intelligence (<a href=\"https:&#x2F;&#x2F;www.airspace-intelligence.com\" rel=\"nofollow\">https:&#x2F;&#x2F;www.airspace-intelligence.com</a>) is hiring in Boston.<p>We are a frontier AI company.",
  created_at: "2026-06-01T15:01:50Z",
  created_at_i: 1748786510,
};

/** Body contains a pipe but header does NOT — must be skipped */
const PIPE_IN_BODY_ONLY: HnComment = {
  id: 48357900,
  author: "user",
  text: "Hey come join our team we&#x27;re growing fast<p>We use tools like TypeScript | React | Postgres in our stack.",
  created_at: "2026-06-01T15:02:10Z",
  created_at_i: 1748786530,
};

/** Empty text string */
const EMPTY_TEXT: HnComment = {
  id: 48357901,
  author: "user",
  text: "",
  created_at: "2026-06-01T15:02:20Z",
  created_at_i: 1748786540,
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("parseHnComment", () => {
  describe("well-formed comment with URL (entity-encoded href)", () => {
    it("returns a NormalizedJob", () => {
      const job = parseHnComment(WELL_FORMED_WITH_URL);
      expect(job).not.toBeNull();
    });

    it("sets source to 'hackernews'", () => {
      expect(parseHnComment(WELL_FORMED_WITH_URL)!.source).toBe("hackernews");
    });

    it("extracts company from first segment", () => {
      expect(parseHnComment(WELL_FORMED_WITH_URL)!.company).toBe("SmarterDx");
    });

    it("extracts title from second segment", () => {
      expect(parseHnComment(WELL_FORMED_WITH_URL)!.title).toBe("150-250k+ + equity + benefits");
    });

    it("sets remote=true when text contains 'Remote'", () => {
      expect(parseHnComment(WELL_FORMED_WITH_URL)!.remote).toBe(true);
    });

    it("decodes entity-encoded URL from href attribute", () => {
      // The href contains &#x2F; for /, must decode to https://smarterdx.com/careers
      expect(parseHnComment(WELL_FORMED_WITH_URL)!.url).toBe("https://smarterdx.com/careers");
    });

    it("sets sourceId to string of comment id", () => {
      expect(parseHnComment(WELL_FORMED_WITH_URL)!.sourceId).toBe("48357734");
    });

    it("sets postedAt as ISO-8601 UTC from created_at_i (unix seconds)", () => {
      const job = parseHnComment(WELL_FORMED_WITH_URL)!;
      expect(job.postedAt).toBe(new Date(1748786463 * 1000).toISOString());
    });

    it("stores original HTML in description", () => {
      const job = parseHnComment(WELL_FORMED_WITH_URL)!;
      // description should be the raw HTML, not decoded
      expect(job.description).toBe(WELL_FORMED_WITH_URL.text);
    });

    it("sets salary fields to null", () => {
      const job = parseHnComment(WELL_FORMED_WITH_URL)!;
      expect(job.salaryMin).toBeNull();
      expect(job.salaryMax).toBeNull();
      expect(job.salaryCurrency).toBeNull();
      expect(job.salaryRaw).toBeNull();
    });

    it("sets tags to empty array", () => {
      expect(parseHnComment(WELL_FORMED_WITH_URL)!.tags).toEqual([]);
    });

    it("sets category and employmentType to null", () => {
      const job = parseHnComment(WELL_FORMED_WITH_URL)!;
      expect(job.category).toBeNull();
      expect(job.employmentType).toBeNull();
    });
  });

  describe("well-formed comment with <i>-wrapped first line", () => {
    it("returns a NormalizedJob (not null)", () => {
      expect(parseHnComment(WELL_FORMED_ITALIC)).not.toBeNull();
    });

    it("extracts company 'Safi' through italic wrapper", () => {
      expect(parseHnComment(WELL_FORMED_ITALIC)!.company).toBe("Safi");
    });

    it("extracts title 'Product Engineer'", () => {
      expect(parseHnComment(WELL_FORMED_ITALIC)!.title).toBe("Product Engineer");
    });

    it("decodes entity-encoded URL from italic-wrapped href", () => {
      expect(parseHnComment(WELL_FORMED_ITALIC)!.url).toBe("https://www.safi.co");
    });
  });

  describe("well-formed comment with no external URL", () => {
    it("returns a NormalizedJob", () => {
      expect(parseHnComment(WELL_FORMED_NO_URL)).not.toBeNull();
    });

    it("falls back to HN permalink when no URL in text", () => {
      const job = parseHnComment(WELL_FORMED_NO_URL)!;
      expect(job.url).toBe(`https://news.ycombinator.com/item?id=${WELL_FORMED_NO_URL.id}`);
    });

    it("company is 'Adacore'", () => {
      expect(parseHnComment(WELL_FORMED_NO_URL)!.company).toBe("Adacore");
    });
  });

  describe("comments that must return null (skipped)", () => {
    it("returns null for null text (deleted comment)", () => {
      expect(parseHnComment(DELETED_COMMENT)).toBeNull();
    });

    it("returns null for empty text", () => {
      expect(parseHnComment(EMPTY_TEXT)).toBeNull();
    });

    it("returns null for prose post with no pipe in first line", () => {
      expect(parseHnComment(NO_PIPE_PROSE)).toBeNull();
    });

    it("returns null when pipe appears only in body, not the header", () => {
      expect(parseHnComment(PIPE_IN_BODY_ONLY)).toBeNull();
    });
  });

  describe("location extraction", () => {
    it("does not use a salary-like segment as location", () => {
      // Salary segment contains digits — must not bleed into location
      const comment: HnComment = {
        id: 99003,
        author: "tester",
        text: "Acme Corp | Backend Engineer | $150,000–$200,000 | Full-time<p>Join our team.",
        created_at: "2026-06-01T15:00:00Z",
        created_at_i: 1748786400,
      };
      expect(parseHnComment(comment)!.location).toBeNull();
    });

    it("extracts a valid city+country location segment", () => {
      const comment: HnComment = {
        id: 99004,
        author: "tester",
        text: "WidgetCo | SRE | Berlin, Germany | Full-time<p>Description.",
        created_at: "2026-06-01T15:00:00Z",
        created_at_i: 1748786400,
      };
      expect(parseHnComment(comment)!.location).toBe("Berlin, Germany");
    });
  });

  describe("remote detection", () => {
    it("sets remote=false when 'remote' does not appear in text", () => {
      const comment: HnComment = {
        id: 99001,
        author: "tester",
        text: "Acme Corp | Backend Engineer | New York, NY | Full-time<p>Join our team onsite.",
        created_at: "2026-06-01T15:00:00Z",
        created_at_i: 1748786400,
      };
      expect(parseHnComment(comment)!.remote).toBe(false);
    });

    it("sets remote=true when REMOTE appears in any segment", () => {
      const comment: HnComment = {
        id: 99002,
        author: "tester",
        text: "WidgetCo | SRE | REMOTE | Full-time<p>Description here.",
        created_at: "2026-06-01T15:00:00Z",
        created_at_i: 1748786400,
      };
      expect(parseHnComment(comment)!.remote).toBe(true);
    });
  });
});
