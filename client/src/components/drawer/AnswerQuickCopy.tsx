import type { AnswerBankRow } from "../../types";
import { CopyButton } from "./CopyButton";

export function AnswerQuickCopy({ answers }: { answers: AnswerBankRow[] }) {
  const filled = answers.filter((a) => a.value);
  if (filled.length === 0) return null;
  return (
    <div>
      <h4 className="text-sm font-semibold text-slate-700">Answer bank — quick copy</h4>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {filled.map((a) => (
          <span
            key={a.key}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs"
          >
            <span className="text-slate-500">{a.label ?? a.key}:</span>
            <span className="max-w-[10rem] truncate font-medium text-slate-700">{a.value}</span>
            <CopyButton text={a.value!} label="⧉" />
          </span>
        ))}
      </div>
    </div>
  );
}
