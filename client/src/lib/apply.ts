export type AtsType = "greenhouse" | "lever" | "ashby";

export function atsFromUrl(url: string | null | undefined): AtsType | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io") return "greenhouse";
    if (host === "jobs.lever.co") return "lever";
    if (host === "jobs.ashbyhq.com") return "ashby";
  } catch {
    return null;
  }
  return null;
}
