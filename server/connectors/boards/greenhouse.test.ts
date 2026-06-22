import { describe, it, expect } from "vitest";
import { mapGreenhouseJob } from "./greenhouse.ts";
import type { GreenhouseJob } from "./greenhouse.ts";

// Real-world sample based on the Stripe board probe (2026-06-19).
// content is HTML-entity-encoded as returned by the API.
const BASE_RAW: GreenhouseJob = {
  id: 7954688,
  title: "Account Executive, AI Sales (Grower)",
  company_name: "Stripe",
  absolute_url: "https://stripe.com/jobs/search?gh_jid=7954688",
  location: { name: "San Francisco, CA" },
  updated_at: "2026-06-19T12:11:02-04:00",
  first_published: "2026-06-02T08:58:57-04:00",
  content:
    "&lt;h2&gt;Who we are&lt;/h2&gt;\n&lt;p&gt;Stripe is a financial infrastructure platform for everyone&#39;s business. &amp;amp; more.&lt;/p&gt;",
  internal_job_id: 123456,
  requisition_id: "REQ-001",
  metadata: null,
};

describe("mapGreenhouseJob", () => {
  it("maps title, company, sourceId, url correctly", () => {
    const job = mapGreenhouseJob(BASE_RAW, "Stripe");
    expect(job.source).toBe("greenhouse");
    expect(job.sourceId).toBe("7954688");
    expect(job.title).toBe("Account Executive, AI Sales (Grower)");
    expect(job.company).toBe("Stripe");
    expect(job.url).toBe("https://stripe.com/jobs/search?gh_jid=7954688");
  });

  it("maps location correctly", () => {
    const job = mapGreenhouseJob(BASE_RAW, "Stripe");
    expect(job.location).toBe("San Francisco, CA");
    expect(job.remote).toBe(false);
  });

  it("detects remote from location name (case-insensitive)", () => {
    const raw: GreenhouseJob = {
      ...BASE_RAW,
      location: { name: "US-Remote, US-San Francisco, US-New York" },
    };
    const job = mapGreenhouseJob(raw, "Stripe");
    expect(job.remote).toBe(true);
  });

  it("handles null location gracefully", () => {
    const raw: GreenhouseJob = { ...BASE_RAW, location: null };
    const job = mapGreenhouseJob(raw, "Stripe");
    expect(job.location).toBeNull();
    expect(job.remote).toBe(false);
  });

  it("converts updated_at to exact UTC ISO (timezone offset applied)", () => {
    const job = mapGreenhouseJob(BASE_RAW, "Stripe");
    // 2026-06-19T12:11:02-04:00 → UTC = +4h → 16:11:02Z
    expect(job.postedAt).toBe("2026-06-19T16:11:02.000Z");
  });

  it("decodes HTML entities in content (named + decimal numeric)", () => {
    const job = mapGreenhouseJob(BASE_RAW, "Stripe");
    // &lt; → <, &gt; → >, &#39; → ', &amp;amp; → &amp; (amp decoded last)
    // Input: &lt;h2&gt;...&lt;/h2&gt;...everyone&#39;s...&amp;amp;...
    expect(job.description).toBe(
      "<h2>Who we are</h2>\n<p>Stripe is a financial infrastructure platform for everyone's business. &amp; more.</p>"
    );
  });

  it("returns null description for empty content", () => {
    const raw: GreenhouseJob = { ...BASE_RAW, content: "" };
    const job = mapGreenhouseJob(raw, "Stripe");
    expect(job.description).toBeNull();
  });

  it("returns null description when content is undefined", () => {
    const raw: GreenhouseJob = { ...BASE_RAW, content: undefined };
    const job = mapGreenhouseJob(raw, "Stripe");
    expect(job.description).toBeNull();
  });

  it("uses label as company fallback when company_name is absent", () => {
    const raw: GreenhouseJob = { ...BASE_RAW, company_name: undefined };
    const job = mapGreenhouseJob(raw, "My Label");
    expect(job.company).toBe("My Label");
  });

  it("uses slug as company fallback when both company_name and label are absent", () => {
    const raw: GreenhouseJob = { ...BASE_RAW, company_name: undefined };
    const job = mapGreenhouseJob(raw, undefined, "stripe");
    expect(job.company).toBe("stripe");
  });

  it("returns all salary fields as null, category null, tags [], employmentType null", () => {
    const job = mapGreenhouseJob(BASE_RAW, "Stripe");
    expect(job.salaryMin).toBeNull();
    expect(job.salaryMax).toBeNull();
    expect(job.salaryCurrency).toBeNull();
    expect(job.salaryRaw).toBeNull();
    expect(job.category).toBeNull();
    expect(job.tags).toEqual([]);
    expect(job.employmentType).toBeNull();
  });

  it("handles hex numeric entities in content", () => {
    const raw: GreenhouseJob = {
      ...BASE_RAW,
      content: "&lt;p&gt;caf&#xE9;&lt;/p&gt;",
    };
    const job = mapGreenhouseJob(raw, "Stripe");
    expect(job.description).toBe("<p>café</p>");
  });
});
