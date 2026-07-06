/** "3d ago" style relative time from an ISO string. */
export function timeAgo(iso: string | null): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const secs = Math.max(0, (Date.now() - then) / 1000);
  const mins = secs / 60;
  const hours = mins / 60;
  const days = hours / 24;
  if (days >= 30) return `${Math.floor(days / 30)}mo ago`;
  if (days >= 1) return `${Math.floor(days)}d ago`;
  if (hours >= 1) return `${Math.floor(hours)}h ago`;
  if (mins >= 1) return `${Math.floor(mins)}m ago`;
  return "just now";
}

/** Salary string when present; "" otherwise. */
export function formatSalary(job: {
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  salaryRaw: string | null;
}): string {
  if (job.salaryRaw) return job.salaryRaw;
  const { salaryMin, salaryMax, salaryCurrency } = job;
  if (salaryMin == null && salaryMax == null) return "";
  const cur = salaryCurrency ? `${salaryCurrency} ` : "";
  const fmt = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`);
  if (salaryMin != null && salaryMax != null) return `${cur}${fmt(salaryMin)}–${fmt(salaryMax)}`;
  return `${cur}${fmt((salaryMin ?? salaryMax)!)}`;
}

export const SOURCE_LABELS: Record<string, string> = {
  remotive: "Remotive",
  arbeitnow: "Arbeitnow",
  adzuna: "Adzuna",
  remoteok: "RemoteOK",
  jobicy: "Jobicy",
  workingnomads: "Working Nomads",
  themuse: "The Muse",
  himalayas: "Himalayas",
  weworkremotely: "We Work Remotely",
  hackernews: "HN Who's Hiring",
  jooble: "Jooble",
  greenhouse: "Greenhouse",
  ashby: "Ashby",
  lever: "Lever",
  // JobSpy multi-board scraper (one source per board)
  indeed: "Indeed",
  naukri: "Naukri",
  google: "Google Jobs",
  linkedin: "LinkedIn",
  glassdoor: "Glassdoor",
  zip_recruiter: "ZipRecruiter",
};
