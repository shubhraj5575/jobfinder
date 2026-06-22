import { describe, it, expect } from "vitest";
import { mapThemuse, type TheMuseJob } from "./themuse.ts";

// Realistic sample captured from live probe:
// curl "https://www.themuse.com/api/public/jobs?page=0&category=Software+Engineer"
const remoteJob: TheMuseJob = {
  id: 5526781,
  name: "Product Engineer II",
  publication_date: "2021-03-31T15:38:22Z",
  company: { id: 12345, name: "Acme Corp", short_name: "acmecorp" },
  locations: [
    { name: "Flexible / Remote" },
    { name: "Los Angeles, CA" },
    { name: "Oakland, CA" },
  ],
  categories: [{ name: "Product" }, { name: "Software Engineer" }],
  levels: [
    { name: "Mid Level", short_name: "mid" },
    { name: "Senior Level", short_name: "senior" },
  ],
  contents: "<p>Build great products.</p>",
  refs: { landing_page: "https://www.themuse.com/jobs/acmecorp/product-engineer-ii" },
};

const noLocationJob: TheMuseJob = {
  id: 18113098,
  name: "LPN - Inpatient",
  publication_date: "2025-03-06T00:50:37Z",
  company: { id: 15001024, name: "Methodist Le Bonheur Healthcare", short_name: "mlh" },
  locations: [{ name: "Hernando, MS" }],
  categories: [],
  levels: [{ name: "Mid Level", short_name: "mid" }],
  contents: "<p>Healthcare role.</p>",
  refs: { landing_page: "https://www.themuse.com/jobs/mlh/lpn-inpatient-d0df71" },
};

const emptyLocationsJob: TheMuseJob = {
  id: 9999999,
  name: "Mystery Role",
  publication_date: "2024-01-15T08:00:00Z",
  company: { id: 1, name: "Startup Inc", short_name: "startup" },
  locations: [],
  categories: [],
  levels: [],
  contents: "",
  refs: { landing_page: "https://www.themuse.com/jobs/startup/mystery-role" },
};

describe("mapThemuse", () => {
  describe("remote job (Flexible / Remote location)", () => {
    const mapped = mapThemuse(remoteJob);

    it("sets source to 'themuse'", () => {
      expect(mapped.source).toBe("themuse");
    });

    it("maps sourceId from id", () => {
      expect(mapped.sourceId).toBe("5526781");
    });

    it("maps title from name", () => {
      expect(mapped.title).toBe("Product Engineer II");
    });

    it("maps company from company.name", () => {
      expect(mapped.company).toBe("Acme Corp");
    });

    it("detects remote=true when any location matches /remote|flexible/i", () => {
      expect(mapped.remote).toBe(true);
    });

    it("joins all location names", () => {
      expect(mapped.location).toBe("Flexible / Remote, Los Angeles, CA, Oakland, CA");
    });

    it("uses first category name", () => {
      expect(mapped.category).toBe("Product");
    });

    it("leaves employmentType null (The Muse `type` is external/native, not a job type)", () => {
      expect(mapped.employmentType).toBeNull();
    });

    it("sets tags from levels[].name array", () => {
      expect(mapped.tags).toEqual(["Mid Level", "Senior Level"]);
    });

    it("maps url from refs.landing_page", () => {
      expect(mapped.url).toBe("https://www.themuse.com/jobs/acmecorp/product-engineer-ii");
    });

    it("maps description from contents", () => {
      expect(mapped.description).toBe("<p>Build great products.</p>");
    });

    it("converts publication_date (ISO with Z) to exact ISO-8601 UTC", () => {
      expect(mapped.postedAt).toBe("2021-03-31T15:38:22.000Z");
    });

    it("all salary fields are null (public API has no salary)", () => {
      expect(mapped.salaryMin).toBeNull();
      expect(mapped.salaryMax).toBeNull();
      expect(mapped.salaryCurrency).toBeNull();
      expect(mapped.salaryRaw).toBeNull();
    });
  });

  describe("non-remote job (physical location only)", () => {
    const mapped = mapThemuse(noLocationJob);

    it("detects remote=false for physical location", () => {
      expect(mapped.remote).toBe(false);
    });

    it("maps location correctly", () => {
      expect(mapped.location).toBe("Hernando, MS");
    });

    it("returns null for category when categories is empty", () => {
      expect(mapped.category).toBeNull();
    });

    it("converts publication_date correctly", () => {
      expect(mapped.postedAt).toBe("2025-03-06T00:50:37.000Z");
    });
  });

  describe("job with no locations and no levels", () => {
    const mapped = mapThemuse(emptyLocationsJob);

    it("returns null location when locations is empty", () => {
      expect(mapped.location).toBeNull();
    });

    it("remote is false when no locations", () => {
      expect(mapped.remote).toBe(false);
    });

    it("tags is empty array when levels is empty", () => {
      expect(mapped.tags).toEqual([]);
    });

    it("description is null when contents is empty string", () => {
      expect(mapped.description).toBeNull();
    });
  });
});
