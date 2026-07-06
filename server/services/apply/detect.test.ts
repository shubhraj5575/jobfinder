import { describe, it, expect } from "vitest";
import { atsFromUrl } from "./detect.ts";

describe("atsFromUrl", () => {
  it("allows only gated ATS hosts", () => {
    expect(atsFromUrl("https://boards.greenhouse.io/acme/jobs/1")).toBe("greenhouse");
    expect(atsFromUrl("https://job-boards.greenhouse.io/acme/jobs/1")).toBe("greenhouse");
    expect(atsFromUrl("https://jobs.lever.co/acme/1")).toBe("lever");
    expect(atsFromUrl("https://jobs.ashbyhq.com/acme/1")).toBe("ashby");
  });

  it("does not infer ATS from source-like paths or lookalike domains", () => {
    expect(atsFromUrl("https://example.com/greenhouse/job")).toBeNull();
    expect(atsFromUrl("https://boards.greenhouse.io.evil.test/acme")).toBeNull();
    expect(atsFromUrl("not a url")).toBeNull();
  });
});
