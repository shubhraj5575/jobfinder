export type AtsType = "greenhouse" | "lever" | "ashby";

const HOSTS: Record<AtsType, string[]> = {
  greenhouse: ["boards.greenhouse.io", "job-boards.greenhouse.io"],
  lever: ["jobs.lever.co"],
  ashby: ["jobs.ashbyhq.com"],
};

export function atsFromUrl(url: string | null | undefined): AtsType | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname.toLowerCase();
    for (const [ats, hosts] of Object.entries(HOSTS) as Array<[AtsType, string[]]>) {
      if (hosts.includes(host)) return ats;
    }
  } catch {
    return null;
  }
  return null;
}
