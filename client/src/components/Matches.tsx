import { useEffect, useState } from "react";
import { api } from "../api";
import type { Job } from "../types";
import JobList from "./JobList";

interface Props {
  trackedJobIds: Set<number>;
  selectedId: number | null;
  onSelect: (job: Job) => void;
  onTrack: (job: Job) => void;
  /** Bump to refetch (App increments it when a pipeline run finishes). */
  reloadKey: number;
  pipelineRunning: boolean;
  onRunPipeline: () => void;
  /** Score-only run (no source fetch) — "score 10 more" affordance. */
  onScoreMore: () => void;
}

/** Ranked "best matches for my resume" view over cached AI scores. */
export default function Matches({
  trackedJobIds,
  selectedId,
  onSelect,
  onTrack,
  reloadKey,
  pipelineRunning,
  onRunPipeline,
  onScoreMore,
}: Props) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api
      .matches()
      .then((r) => {
        setJobs(r.jobs);
        setTotal(r.total);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [reloadKey]);

  if (!loading && jobs.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-8">
        <div className="max-w-md rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
          <div className="text-3xl">⚡</div>
          <h3 className="mt-2 text-lg font-semibold text-slate-800">No matches scored yet</h3>
          <p className="mt-1 text-sm text-slate-500">
            Run the pipeline to pull fresh remote Business / Data / Product Analyst jobs,
            screen out roles you can't apply to, score the rest against your resume, and
            auto-queue the best eligible ones with tailored docs.
          </p>
          <button
            onClick={onRunPipeline}
            disabled={pipelineRunning}
            className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60"
          >
            {pipelineRunning ? "Pipeline running…" : "⚡ Run pipeline"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2">
        <span className="text-xs text-slate-500">
          Best resume matches first — {total} scored · blocked/ineligible listings hidden
        </span>
        <button
          onClick={onScoreMore}
          disabled={pipelineRunning}
          className="ml-auto rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-white disabled:opacity-60"
          title="Score the next batch of unscored remote role-matching jobs (no re-fetch)"
        >
          {pipelineRunning ? "Working…" : "✨ Score 10 more"}
        </button>
      </div>
      <JobList
        jobs={jobs}
        total={total}
        loading={loading}
        trackedJobIds={trackedJobIds}
        selectedId={selectedId}
        onSelect={onSelect}
        onTrack={onTrack}
      />
    </div>
  );
}
