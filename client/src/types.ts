export interface Job {
  id: number;
  source: string;
  sourceId: string;
  title: string;
  company: string;
  location: string | null;
  remote: boolean;
  tags: string[];
  category: string | null;
  employmentType: string | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  salaryRaw: string | null;
  url: string;
  description: string | null;
  postedAt: string | null;
  fetchedAt: string;
  dedupKey: string;
  /** Every source this collapsed listing was found on (1+). Drives "also on …" badges. */
  sources: string[];
}

export type ApplicationStatus =
  | "Saved"
  | "Applied"
  | "Interviewing"
  | "Offer"
  | "Rejected";

export const STATUSES: ApplicationStatus[] = [
  "Saved",
  "Applied",
  "Interviewing",
  "Offer",
  "Rejected",
];

export interface Application {
  id: number;
  jobId: number;
  status: ApplicationStatus;
  notes: string | null;
  appliedAt: string | null;
  createdAt: string;
  updatedAt: string;
  tailoredDocId: number | null;
}

export interface ApplicationWithJob extends Application {
  job: Job;
}

export interface Filters {
  q: string;
  sources: string[];
  tags: string[];
  category: string;
  employmentType: string;
  remote: "any" | "true" | "false";
  since: string; // days, "" = any
  location: string;
  hasSalary: boolean;
}

export const EMPTY_FILTERS: Filters = {
  q: "",
  sources: [],
  tags: [],
  category: "",
  employmentType: "",
  remote: "any",
  since: "",
  location: "",
  hasSalary: false,
};

export interface Meta {
  total: number;
  sources: { source: string; n: number }[];
  categories: { category: string; n: number }[];
  employmentTypes: { employmentType: string; n: number }[];
  tags: { tag: string; n: number }[];
  registry: { name: string; label: string; enabled: boolean }[];
}

export interface SourceResult {
  source: string;
  label: string;
  status: "ok" | "skipped" | "error";
  count: number;
  error?: string;
}

export interface RefreshResult {
  sources: SourceResult[];
  totalUpserted: number;
  ranAt: string;
}

export interface SavedSearch {
  id: number;
  name: string;
  query: Partial<Filters>;
  createdAt: string;
}

export type BoardType = "greenhouse" | "lever" | "ashby";

export interface WatchlistCompany {
  id: number;
  boardType: BoardType;
  slug: string;
  label: string | null;
}

export interface Stats {
  byStatus: Record<ApplicationStatus, number>;
  total: number;
  overTime: { date: string; n: number }[];
  appliedOut: number;
  responses: number;
  responseRate: number;
}
