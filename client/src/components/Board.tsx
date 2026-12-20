import { useState } from "react";
import type { ApplicationStatus, ApplicationWithJob, Job } from "../types";
import { STATUSES } from "../types";
import { SOURCE_LABELS, formatSalary, timeAgo } from "../lib/format";
import { eventChipLabel, isOverdue } from "../lib/calendar";
import { api, scoreColor } from "../api";

/** Copies the subscribable feed URL — paste once into Google/Apple Calendar
 *  ("add calendar from URL") and every 📅 next step syncs automatically. */
function CalendarFeedButton() {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(api.calendarFeedUrl());
          setCopied(true);
          setTimeout(() => setCopied(false), 2500);
        } catch {
          /* clipboard unavailable */
        }
      }}
      title="Copy the calendar feed URL, then in Google Calendar: Other calendars → + → From URL. All scheduled next steps stay in sync."
      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
    >
      {copied ? "Feed URL copied ✓ — paste in Google Calendar → From URL" : "📅 Sync to calendar"}
    </button>
  );
}

interface Props {
  applications: ApplicationWithJob[];
  onMove: (appId: number, status: ApplicationStatus) => void;
  onSelect: (job: Job) => void;
  onDelete: (appId: number) => void;
  applyReviewCount?: number;
}

const COLUMN_ACCENT: Record<ApplicationStatus, string> = {
  Saved: "border-t-slate-400",
  Applied: "border-t-blue-500",
  "In Process": "border-t-amber-500",
  Interviewing: "border-t-violet-500",
  Offer: "border-t-emerald-500",
  Rejected: "border-t-red-500",
};

function deadlineMs(value: string): number {
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const d = new Date(dateOnly ? `${value}T23:59:59` : value);
  return d.getTime();
}

function deadlineChip(deadline: string | null | undefined): { label: string; urgent: boolean } | null {
  if (!deadline) return null;
  const ms = deadlineMs(deadline);
  if (Number.isNaN(ms)) return null;
  const diff = ms - Date.now();
  const urgent = diff < 48 * 60 * 60 * 1000;
  if (diff < 0) return { label: "deadline overdue", urgent: true };
  const days = Math.ceil(diff / (24 * 60 * 60 * 1000));
  if (days <= 1) return { label: "deadline today", urgent };
  return { label: `deadline ${days}d`, urgent };
}

export default function Board({ applications, onMove, onSelect, onDelete, applyReviewCount = 0 }: Props) {
  const [dragId, setDragId] = useState<number | null>(null);
  const [overCol, setOverCol] = useState<ApplicationStatus | null>(null);

  const byStatus = (s: ApplicationStatus) => applications.filter((a) => a.status === s);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2">
        <span className="text-xs text-slate-500">
          Saved = your apply queue — the pipeline drops eligible high-scorers here with docs ready
        </span>
        {applyReviewCount > 0 && (
          <span className="rounded bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700">
            {applyReviewCount} apply review
          </span>
        )}
        <span className="ml-auto">
          <CalendarFeedButton />
        </span>
      </div>
      <div className="flex-1 overflow-x-auto p-4">
        <div className="flex gap-3 min-w-max h-full">
        {STATUSES.map((status) => {
          const cards = byStatus(status);
          return (
            <div
              key={status}
              onDragOver={(e) => {
                e.preventDefault();
                setOverCol(status);
              }}
              onDragLeave={() => setOverCol((c) => (c === status ? null : c))}
              onDrop={() => {
                if (dragId != null) onMove(dragId, status);
                setDragId(null);
                setOverCol(null);
              }}
              className={`flex w-72 flex-col rounded-xl border-t-4 bg-slate-100/70 ${COLUMN_ACCENT[status]} ${
                overCol === status ? "ring-2 ring-blue-300" : ""
              }`}
            >
              <div className="flex items-center justify-between px-3 py-2.5">
                <span className="text-sm font-semibold text-slate-700">{status}</span>
                <span className="rounded-full bg-white px-2 py-0.5 text-xs text-slate-500">
                  {cards.length}
                </span>
              </div>

              <div className="flex-1 space-y-2 overflow-y-auto px-2 pb-3">
                {cards.map((app) => {
                    const deadline = deadlineChip(app.job.deadline);
                    const salary = formatSalary(app.job) || "salary n/a";
                    const location = app.job.remote ? "Remote" : app.job.location || "location n/a";
                    return (
                      <div
                        key={app.id}
                        draggable
                        onDragStart={() => setDragId(app.id)}
                        onDragEnd={() => setDragId(null)}
                        onClick={() => onSelect(app.job)}
                        className={`group cursor-grab rounded-lg border border-slate-200 bg-white p-3 shadow-sm active:cursor-grabbing ${
                          dragId === app.id ? "opacity-50" : ""
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-medium text-slate-800 line-clamp-2">
                            {app.job.match && (
                              <span
                                title={app.job.match.rationale ?? "AI match score"}
                                className={`mr-1.5 rounded px-1 py-0.5 text-[11px] font-bold ${scoreColor(
                                  app.job.match.matchScore
                                )}`}
                              >
                                {app.job.match.matchScore}
                              </span>
                            )}
                            {app.job.title}
                          </p>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onDelete(app.id);
                            }}
                            className="text-slate-300 opacity-0 transition group-hover:opacity-100 hover:text-red-500"
                            aria-label="Remove"
                          >
                            ✕
                          </button>
                        </div>
                        <p className="mt-0.5 truncate text-xs text-slate-500">{app.job.company}</p>

                        <div className="mt-2 flex flex-wrap gap-1">
                          <span className="rounded bg-green-50 px-1.5 py-0.5 text-[11px] font-medium text-green-700">
                            {salary}
                          </span>
                          <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[11px] font-medium text-blue-700">
                            {location}
                          </span>
                          {deadline && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                                deadline.urgent
                                  ? "bg-red-50 text-red-600"
                                  : "bg-amber-50 text-amber-700"
                              }`}
                              title={app.job.deadlineSource ?? "deadline"}
                            >
                              {deadline.label}
                            </span>
                          )}
                          {app.ghosted && (
                            <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[11px] font-medium text-rose-700">
                              ghosted
                            </span>
                          )}
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-400">
                          <span>{SOURCE_LABELS[app.job.source] ?? app.job.source}</span>
                          {app.daysInColumn != null && <span>· {app.daysInColumn}d here</span>}
                          {app.appliedAt && <span>· applied {timeAgo(app.appliedAt)}</span>}
                          {app.lastActivityAt && <span>· active {timeAgo(app.lastActivityAt)}</span>}
                        </div>

                        {(app.rejectionFeedback || app.notes) && (
                          <p className="mt-2 line-clamp-2 border-t border-slate-100 pt-2 text-xs text-slate-600">
                            {app.rejectionFeedback || app.notes}
                          </p>
                        )}

                        {app.nextEventAt && (
                          <div
                            className={`mt-1.5 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                              isOverdue(app.nextEventAt)
                                ? "bg-red-50 text-red-600"
                                : "bg-amber-50 text-amber-700"
                            }`}
                            title={app.nextEventTitle ?? "Next step"}
                          >
                            {app.nextEventTitle ? `${app.nextEventTitle} · ` : ""}
                            {eventChipLabel(app.nextEventAt)}
                          </div>
                        )}
                      </div>
                    );
                })}
                {cards.length === 0 && (
                  <div className="rounded-lg border border-dashed border-slate-300 py-6 text-center text-xs text-slate-400">
                    Drop here
                  </div>
                )}
              </div>
            </div>
          );
        })}
        </div>
      </div>
    </div>
  );
}
