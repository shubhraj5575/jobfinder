import type { TailoredDoc } from "../../types";
import { api, scoreColor } from "../../api";
import { CopyButton } from "./CopyButton";

/** Compact "ATS 82" badge, colored using the same score-color convention as
 *  match scores elsewhere in the app. */
function AtsBadge({ score }: { score: number }) {
  return (
    <span className={`rounded px-1.5 py-0.5 text-xs font-bold ${scoreColor(score)}`}>
      ATS {score}
    </span>
  );
}

/** Missing-keyword chips (or an "all covered" note) + matched/total count,
 *  shown under the ATS badge when the tailored doc carries ATS data. */
function AtsKeywords({ matched, missing }: { matched: string[] | null; missing: string[] | null }) {
  const matchedCount = matched?.length ?? 0;
  const missingList = missing ?? [];
  const total = matchedCount + missingList.length;

  return (
    <div className="mt-2">
      {total > 0 && (
        <p className="text-xs text-slate-500">
          {matchedCount}/{total} keywords
        </p>
      )}
      {missingList.length > 0 ? (
        <div className="mt-1 flex flex-wrap gap-1">
          <span className="text-[11px] font-medium text-slate-400">Missing keywords:</span>
          {missingList.map((kw) => (
            <span
              key={kw}
              className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700"
            >
              {kw}
            </span>
          ))}
        </div>
      ) : (
        <p className="mt-1 text-[11px] text-slate-400">✓ All keywords covered</p>
      )}
    </div>
  );
}

/** Download links for the tailored resume (PDF/DOCX) and cover letter (PDF). */
function DownloadLinks({ doc }: { doc: TailoredDoc }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <a
        href={api.resumePdfUrl(doc.id)}
        download
        className="rounded border border-slate-300 px-2 py-0.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
      >
        PDF
      </a>
      <a
        href={api.resumeDocxUrl(doc.id)}
        download
        className="rounded border border-slate-300 px-2 py-0.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
      >
        DOCX
      </a>
      {doc.coverLetterMarkdown && (
        <a
          href={api.coverLetterPdfUrl(doc.id)}
          download
          className="rounded border border-slate-300 px-2 py-0.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
        >
          Cover letter PDF
        </a>
      )}
    </div>
  );
}

export function TailorPanel({
  doc,
  tailoring,
  onTailor,
}: {
  doc: TailoredDoc | null;
  tailoring: boolean;
  onTailor: () => void;
}) {
  return (
    <div>
      <div className="flex items-center gap-2">
        <h4 className="text-sm font-semibold text-slate-700">Tailored documents</h4>
        {doc?.atsScore != null && <AtsBadge score={doc.atsScore} />}
        <button
          onClick={onTailor}
          disabled={tailoring}
          className="ml-auto rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-60"
        >
          {tailoring ? "Generating…" : doc ? "Regenerate" : "✨ Tailor resume + cover letter"}
        </button>
      </div>
      {doc?.atsScore != null && <AtsKeywords matched={doc.atsMatched} missing={doc.atsMissing} />}
      {doc && (
        <div className="mt-2 space-y-3">
          <DownloadLinks doc={doc} />
          {doc.resumeMarkdown && (
            <div className="rounded-lg border border-slate-200">
              <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-1.5">
                <span className="text-xs font-medium text-slate-500">Resume (markdown)</span>
                <span className="ml-auto">
                  <CopyButton text={doc.resumeMarkdown} />
                </span>
              </div>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap px-3 py-2 text-xs text-slate-700">
                {doc.resumeMarkdown}
              </pre>
            </div>
          )}
          {doc.coverLetterMarkdown && (
            <div className="rounded-lg border border-slate-200">
              <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-1.5">
                <span className="text-xs font-medium text-slate-500">Cover letter</span>
                <span className="ml-auto">
                  <CopyButton text={doc.coverLetterMarkdown} />
                </span>
              </div>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap px-3 py-2 text-xs text-slate-700">
                {doc.coverLetterMarkdown}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
