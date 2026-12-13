// One paper source (arXiv, Crossref …) of the search running now: a spinner
// while it is asked, a tick and the number of results, "waiting 3s" while it
// asks Texo to slow down, or "busy" when it couldn't answer.

import { Check, Clock, Loader2, TriangleAlert } from "../../../components/icons";
import type { SourceChip as Chip } from "../../../lib/agentsApi";

/** Plain words for a chip, for its tooltip and screen readers. */
export function sourceChipText(chip: Chip): string {
  switch (chip.state) {
    case "pending":
      return `${chip.source}: asking`;
    case "ok":
      return chip.detail ? `${chip.source}: ${chip.detail} found` : `${chip.source}: answered`;
    case "waiting":
      return chip.detail ? `${chip.source}: waiting ${chip.detail}` : `${chip.source}: waiting`;
    case "degraded":
      return chip.detail ? `${chip.source}: ${chip.detail}` : `${chip.source}: busy, skipped`;
  }
}

export function SourceChip({ chip }: { chip: Chip }) {
  const text = sourceChipText(chip);
  return (
    <span
      title={text}
      aria-label={text}
      className="inline-flex items-center gap-1 text-xs text-muted"
    >
      {chip.state === "pending" && <Loader2 size={12} className="animate-spin" aria-hidden="true" />}
      {chip.state === "ok" && <Check size={12} className="text-success" aria-hidden="true" />}
      {chip.state === "waiting" && <Clock size={12} className="text-warning" aria-hidden="true" />}
      {chip.state === "degraded" && <TriangleAlert size={12} aria-hidden="true" />}
      <span aria-hidden="true">{chip.source}</span>
      {chip.state === "ok" && chip.detail && (
        <span aria-hidden="true" className="tabular-nums">
          {chip.detail}
        </span>
      )}
      {chip.state === "waiting" && (
        <span aria-hidden="true">
          {chip.detail ? `waiting ${chip.detail}` : "waiting"}
        </span>
      )}
      {chip.state === "degraded" && <span aria-hidden="true">busy</span>}
    </span>
  );
}
