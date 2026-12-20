export interface MatchDimension {
  score: number;
  note: string;
}
export interface MatchDimensions {
  skills?: MatchDimension;
  seniority?: MatchDimension;
  domain?: MatchDimension;
  location?: MatchDimension;
}

/** Cached AI match score for a job (Phase 2). */
export interface JobMatch {
  id: number;
  jobId: number;
  matchScore: number;
  archetype: string | null;
  rationale: string | null;
  dimensions: MatchDimensions | null;
  provider: string | null;
  createdAt: string;
  /** LLM eligibility verdict vs work-auth/seniority; null = unknown. */
  eligible: boolean | null;
  eligibilityFlags: string[] | null;
}

/** Regex pre-screen verdict stored on the job row; null = unscreened. */
export type Eligibility = "pass" | "review" | "blocked";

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
  /** Cached AI match score, attached read-time by /search and /jobs/:id. */
  match?: JobMatch | null;
  eligibility?: Eligibility | null;
  eligibilityReason?: string | null;
  // P2.1: scanned deadline (ISO date/datetime) + how it was found.
  // deadlineSource: null = unscanned, 'none' = scanned-nothing-found,
  // 'regex'/'llm' = extracted. deadline scanning itself lands in a later phase.
  deadline?: string | null;
  deadlineSource?: "none" | "regex" | "llm" | null;
}

export type ApplicationStatus =
  | "Saved"
  | "Applied"
  | "In Process"
  | "Interviewing"
  | "Offer"
  | "Rejected";

export const STATUSES: ApplicationStatus[] = [
  "Saved",
  "Applied",
  "In Process",
  "Interviewing",
  "Offer",
  "Rejected",
];

export interface Application {
  id: number;
  jobId: number;
  status: ApplicationStatus;
  notes: string | null;
  rejectionFeedback: string | null;
  appliedAt: string | null;
  createdAt: string;
  updatedAt: string;
  tailoredDocId: number | null;
  /** Scheduled next step (interview/follow-up/deadline) — feeds calendar + 📅 chips. */
  nextEventAt: string | null;
  nextEventTitle: string | null;
  // P2.1: free-text offer terms, captured once status reaches "Offer".
  offerSalary: string | null;
  offerJoiningDate: string | null;
}

/** Fields the client may PATCH on an application. */
export interface ApplicationPatch {
  status?: ApplicationStatus;
  notes?: string | null;
  rejectionFeedback?: string | null;
  nextEventAt?: string | null;
  nextEventTitle?: string | null;
  offerSalary?: string | null;
  offerJoiningDate?: string | null;
}

export interface ApplicationWithJob extends Application {
  job: Job;
  ghosted?: boolean;
  daysInColumn?: number;
  lastActivityAt?: string | null;
}

// P2.1: mirrors server/db/schema.ts EVENT_KINDS — keep both lists in sync.
export type EventKind = "apply_deadline" | "follow_up" | "interview" | "offer_deadline" | "other";
export type EventSource = "user" | "pipeline" | "email" | "worker" | "backfill";

/** Per-application timeline entry (interview, deadline, follow-up). Wired to
 *  the UI in P2.4; the events service/routes land in a later task. */
export interface ApplicationEvent {
  id: number;
  applicationId: number;
  kind: EventKind;
  title: string;
  at: string;
  durationMinutes: number | null;
  notes: string | null;
  source: EventSource;
  completed: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StatusHistory {
  id: number;
  applicationId: number;
  fromStatus: ApplicationStatus | null;
  toStatus: ApplicationStatus;
  source: EventSource;
  note: string | null;
  at: string;
}

export interface EmailRow {
  id: number;
  messageId: string;
  uid: number;
  mailbox: string;
  fromAddress: string;
  subject: string;
  bodyText: string;
  receivedAt: string;
  classification: "rejection" | "offer" | "interview" | "applied_confirmation" | "other";
  confidence: number;
  matchedApplicationId: number | null;
  needsReview: boolean;
  createdAt: string;
}

export interface EmailStatus {
  configured: boolean;
  dailyScheduled: boolean;
  autoMove: boolean;
  sync: { mailbox: string; uidValidity: number | null; lastUid: number | null; lastPolledAt: string }[];
  counts: { total: number; review: number };
}

export type ApplyAttemptStatus =
  | "queued"
  | "filling"
  | "needs_review"
  | "approved"
  | "submitting"
  | "submitted"
  | "failed"
  | "needs_human"
  | "cancelled";

export interface ApplyAttempt {
  id: number;
  applicationId: number;
  atsType: "greenhouse" | "lever" | "ashby";
  applyUrl: string;
  status: ApplyAttemptStatus;
  formSnapshot: Record<string, unknown> | null;
  answersUsed: Record<string, unknown> | null;
  screenshotPath: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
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

/** Search defaults: no remote filter (India onsite jobs are in scope too — geo matching handles fit).
 *  Currently identical to EMPTY_FILTERS; kept separate so future defaults have a home. */
export const DEFAULT_FILTERS: Filters = { ...EMPTY_FILTERS };

export type PipelineStage =
  | "idle"
  | "refresh"
  | "score"
  | "queue"
  | "tailor"
  | "done"
  | "error";

/** Progress of the one-click fetch→screen→score→queue→tailor pipeline. */
export interface PipelineStatus {
  running: boolean;
  stage: PipelineStage;
  startedAt: string | null;
  finishedAt: string | null;
  refresh: RefreshResult | null;
  candidates: number;
  /** Role-matching jobs the eligibility screen excluded (never LLM-scored). */
  screenedOut: number;
  toScore: number;
  scored: number;
  /** Eligible high-scorers auto-added to the board this run. */
  queued: number;
  toTailor: number;
  /** Tailored resume+cover-letter docs generated this run. */
  tailored: number;
  warning: string | null;
  error: string | null;
}

export interface Meta {
  total: number;
  sources: { source: string; n: number }[];
  categories: { category: string; n: number }[];
  employmentTypes: { employmentType: string; n: number }[];
  tags: { tag: string; n: number }[];
  registry: { name: string; label: string; enabled: boolean }[];
  llm: { configured: boolean; provider: string | null };
}

// Mirrors server/services/profile.ts ARCHETYPES — keep both lists in sync.
export const ARCHETYPES = [
  "ai_pm",
  "pm_apm",
  "ai_engineer",
  "business_data_analyst",
  "strategy_consulting",
  "bizops_operations",
] as const;
export type Archetype = (typeof ARCHETYPES)[number];

export const ARCHETYPE_LABELS: Record<Archetype, string> = {
  ai_pm: "AI Product Manager",
  pm_apm: "Product / Associate PM",
  ai_engineer: "AI Product Engineer",
  business_data_analyst: "Business / Data Analyst",
  strategy_consulting: "Strategy / Consulting",
  bizops_operations: "BizOps / Operations",
};

export interface ProfilePreferences {
  geo: string[];
  remoteOk: boolean;
  salaryExpectation?: string;
  workAuth?: string;
  noticePeriodDays?: number;
}
export interface ProfileExperience {
  company: string;
  title: string;
  period?: string;
  achievements: string[];
}
export interface ProfileEducation {
  school: string;
  degree?: string;
  period?: string;
}
export interface Profile {
  summary: string;
  targetRoles: string[];
  targetArchetypes: Archetype[];
  skills: string[];
  experiences: ProfileExperience[];
  education: ProfileEducation[];
  preferences: ProfilePreferences;
}
export interface ProfileRow {
  profile: Profile;
  filePath: string | null;
  updatedAt: string;
}

export interface TailoredDoc {
  id: number;
  jobId: number;
  resumeMarkdown: string | null;
  coverLetterMarkdown: string | null;
  matchScore: number | null;
  createdAt: string;
  // P1.2: ATS gate score (pure keyword coverage) for the kept doc, + which
  // keywords matched/were missing. NULL/absent = pre-P1.2 row.
  atsScore: number | null;
  atsMatched: string[] | null;
  atsMissing: string[] | null;
}

export interface AnswerBankRow {
  id: number;
  key: string;
  label: string | null;
  value: string | null;
  updatedAt: string;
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
