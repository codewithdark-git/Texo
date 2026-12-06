// The reviewer's automatic checks (no model is asked): one row per check, worst first,
// with its details and a click to jump to the first finding.

import { useState } from "react";
import { AlertTriangle, CheckCircle2, Codicon, XCircle } from "../../components/icons";
import { checklistSummary, sortChecks, type Check, type CheckStatus } from "../../lib/reviewApi";
import { locationText } from "./reviewLogic";

const ICON: Record<CheckStatus, { Icon: typeof CheckCircle2; cls: string; word: string }> = {
  pass: { Icon: CheckCircle2, cls: "text-success", word: "OK" },
  warn: { Icon: AlertTriangle, cls: "text-warning", word: "Warning" },
  fail: { Icon: XCircle, cls: "text-danger", word: "Problem" },
};

export function ChecklistView({ checks, onJump }: { checks: Check[]; onJump?: (file: string, line: number) => void }) {
  if (!checks.length) return <p className="text-xs text-muted">The automatic checks weren't run for this review.</p>;
  return (
    <div>
      <p className="mb-1.5 text-xs text-muted">{checklistSummary(checks)}</p>
      <ul>
        {sortChecks(checks).map((c) => (
          <CheckRow key={c.id} check={c} onJump={onJump} />
        ))}
      </ul>
    </div>
  );
}

function CheckRow({ check, onJump }: { check: Check; onJump?: (file: string, line: number) => void }) {
  const [open, setOpen] = useState(check.status === "fail");
  const { Icon, cls, word } = ICON[check.status];
  const where = locationText(check.file, check.line);
  const hasDetails = check.details.length > 0;
  return (
    <li className="text-[13px]">
      <div className="flex min-h-[22px] items-center gap-2">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left disabled:cursor-default"
          onClick={() => setOpen(!open)}
          disabled={!hasDetails}
          aria-expanded={hasDetails ? open : undefined}
        >
          <Codicon name={open ? "chevron-down" : "chevron-right"} className={`text-muted ${hasDetails ? "" : "invisible"}`} />
          <Icon className={cls} aria-label={word} />
          <span className="truncate">{check.title}</span>
        </button>
        {where && onJump && (
          <button
            type="button"
            className="shrink-0 text-accent hover:underline"
            title="Show this place in the editor"
            onClick={() => onJump(check.file!, check.line ?? 1)}
          >
            {where}
          </button>
        )}
      </div>
      {open && hasDetails && (
        <ul className="mb-1 ml-[38px] list-disc space-y-0.5 pl-3 text-xs text-muted">
          {check.details.map((d, i) => (
            <li key={i} className="select-text">
              {d}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
