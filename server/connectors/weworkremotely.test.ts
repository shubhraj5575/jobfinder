import { describe, it, expect } from "vitest";
import { mapWeworkremotely } from "./weworkremotely.ts";
import type { WwrItem } from "./weworkremotely.ts";

// Realistic parsed item from live probe of remote-programming-jobs.rss (2026-06-22)
// Title format: "Company Name: Job Title"
const RAW_WITH_TYPE: WwrItem = {
  title: "Anexia Internetdienstleistungs: Technical Advisor – Training & Quality (M/W/D)",
  region: "Anywhere in the World",
  category: "Back-End Programming",
  type: "Full-Time",
  pubDate: "Thu, 04 Jun 2026 16:08:35 +0000",
  guid: "https://weworkremotely.com/remote-jobs/anexia-internetdienstleistungs-technical-advisor-training-quality-m-w-d",
  link: "https://weworkremotely.com/remote-jobs/anexia-internetdienstleistungs-technical-advisor-training-quality-m-w-d",
  description: "<p>Job description HTML content here.</p>",
};

// Item without a <type> field (as seen in programming feed)
const RAW_NO_TYPE: WwrItem = {
  title: "Adoreal: Web Development Manager (Marketing & Webflow)",
  region: "Anywhere in the World",
  category: "Back-End Programming",
  pubDate: "Thu, 04 Jun 2026 16:08:35 +0000",
  guid: "https://weworkremotely.com/remote-jobs/adoreal-web-development-manager-marketing-webflow",
  link: "https://weworkremotely.com/remote-jobs/adoreal-web-development-manager-marketing-webflow",
  description: "<p>Another job.</p>",
};

// Item with no colon in the title — fallback: title=full, company=""
const RAW_NO_COLON: WwrItem = {
  title: "Senior Engineer Remote Position",
  region: null,
  category: "Full-Stack Programming",
  pubDate: "Mon, 22 Jun 2026 12:00:00 +0000",
  guid: "https://weworkremotely.com/remote-jobs/some-job",
  link: "https://weworkremotely.com/remote-jobs/some-job",
  // description omitted — RSS may not include it; the mapper coalesces to null
};

// Item with no description and no region
const RAW_MINIMAL: WwrItem = {
  title: "Acme Corp: Backend Developer",
  region: undefined,
  category: undefined,
  pubDate: "Mon, 22 Jun 2026 09:30:00 +0000",
  guid: "https://weworkremotely.com/remote-jobs/acme-corp-backend-developer",
  link: "https://weworkremotely.com/remote-jobs/acme-corp-backend-developer",
  description: undefined,
};

describe("mapWeworkremotely", () => {
  it("sets source to 'weworkremotely'", () => {
    expect(mapWeworkremotely(RAW_WITH_TYPE).source).toBe("weworkremotely");
  });

  it("sets sourceId from guid", () => {
    expect(mapWeworkremotely(RAW_WITH_TYPE).sourceId).toBe(
      "https://weworkremotely.com/remote-jobs/anexia-internetdienstleistungs-technical-advisor-training-quality-m-w-d"
    );
  });

  it("splits title on first ': ' — company left, title right", () => {
    const result = mapWeworkremotely(RAW_WITH_TYPE);
    expect(result.company).toBe("Anexia Internetdienstleistungs");
    expect(result.title).toBe("Technical Advisor – Training & Quality (M/W/D)");
  });

  it("splits on the FIRST colon only when multiple colons exist", () => {
    const item: WwrItem = {
      ...RAW_WITH_TYPE,
      title: "Acme: Senior Dev: Full-Stack",
    };
    const result = mapWeworkremotely(item);
    expect(result.company).toBe("Acme");
    expect(result.title).toBe("Senior Dev: Full-Stack");
  });

  it("falls back to full title and empty company when no colon in title", () => {
    const result = mapWeworkremotely(RAW_NO_COLON);
    expect(result.title).toBe("Senior Engineer Remote Position");
    expect(result.company).toBe("");
  });

  it("sets remote: true (WWR is all remote)", () => {
    expect(mapWeworkremotely(RAW_WITH_TYPE).remote).toBe(true);
    expect(mapWeworkremotely(RAW_NO_COLON).remote).toBe(true);
  });

  it("sets location from region", () => {
    expect(mapWeworkremotely(RAW_WITH_TYPE).location).toBe("Anywhere in the World");
  });

  it("sets location to null when region is null", () => {
    expect(mapWeworkremotely(RAW_NO_COLON).location).toBeNull();
  });

  it("sets location to null when region is undefined", () => {
    expect(mapWeworkremotely(RAW_MINIMAL).location).toBeNull();
  });

  it("sets category from <category> field", () => {
    expect(mapWeworkremotely(RAW_WITH_TYPE).category).toBe("Back-End Programming");
  });

  it("sets category to null when absent", () => {
    expect(mapWeworkremotely(RAW_MINIMAL).category).toBeNull();
  });

  it("sets tags to empty array", () => {
    expect(mapWeworkremotely(RAW_WITH_TYPE).tags).toEqual([]);
  });

  it("sets employmentType from <type> field when present", () => {
    expect(mapWeworkremotely(RAW_WITH_TYPE).employmentType).toBe("Full-Time");
  });

  it("sets employmentType to null when <type> is absent", () => {
    expect(mapWeworkremotely(RAW_NO_TYPE).employmentType).toBeNull();
  });

  it("sets all salary fields to null (WWR doesn't provide salary)", () => {
    const result = mapWeworkremotely(RAW_WITH_TYPE);
    expect(result.salaryMin).toBeNull();
    expect(result.salaryMax).toBeNull();
    expect(result.salaryCurrency).toBeNull();
    expect(result.salaryRaw).toBeNull();
  });

  it("sets url from link", () => {
    expect(mapWeworkremotely(RAW_WITH_TYPE).url).toBe(
      "https://weworkremotely.com/remote-jobs/anexia-internetdienstleistungs-technical-advisor-training-quality-m-w-d"
    );
  });

  it("sets description from <description> field when present", () => {
    expect(mapWeworkremotely(RAW_WITH_TYPE).description).toBe(
      "<p>Job description HTML content here.</p>"
    );
  });

  it("sets description to null when absent", () => {
    expect(mapWeworkremotely(RAW_MINIMAL).description).toBeNull();
  });

  it("parses RFC-822 pubDate into ISO-8601 UTC string", () => {
    // "Thu, 04 Jun 2026 16:08:35 +0000" → "2026-06-04T16:08:35.000Z"
    const result = mapWeworkremotely(RAW_WITH_TYPE);
    expect(result.postedAt).toBe("2026-06-04T16:08:35.000Z");
  });

  it("parses a different RFC-822 date correctly", () => {
    // "Mon, 22 Jun 2026 12:00:00 +0000" → "2026-06-22T12:00:00.000Z"
    const result = mapWeworkremotely(RAW_NO_COLON);
    expect(result.postedAt).toBe("2026-06-22T12:00:00.000Z");
  });

  it("sets postedAt to null for invalid/missing date", () => {
    const item: WwrItem = { ...RAW_WITH_TYPE, pubDate: "not-a-date" };
    expect(mapWeworkremotely(item).postedAt).toBeNull();
  });

  it("sets postedAt to null when pubDate is undefined", () => {
    const item: WwrItem = { ...RAW_WITH_TYPE, pubDate: undefined };
    expect(mapWeworkremotely(item).postedAt).toBeNull();
  });
});
