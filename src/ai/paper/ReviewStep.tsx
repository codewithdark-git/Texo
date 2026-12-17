// Step 5: the draft is done and waits in the changes: the report, and the way
// to the review, where nothing is saved before the user accepts it.

import { Button } from "../../components/Dialog";
import type { Report, RunSummary } from "../../lib/agentsApi";
import { openAgentDialog } from "../agents/dialogStore";
import { isPaperReport } from "./paperLogic";
import { PaperReportView } from "./PaperReportView";

export function ReviewStep({ run, report }: { run: RunSummary; report: Report | null | undefined }) {
  const toReview = run.pendingFiles > 0 || run.conflictFiles > 0;
  return (
    <section aria-label="Review" className="flex flex-col gap-3">
      <div className="border-y border-border py-3">
        <p className="max-w-[75ch]">
          {toReview
            ? "The draft isn't in your project yet. Look through the changes and accept what you want to keep."
            : "You have been through the changes. What you accepted is in your project."}{" "}
          AI wrote it: check every number, claim and citation before you hand it in.
        </p>
        <Button variant={toReview ? "primary" : "secondary"} className="mt-2" onClick={() => openAgentDialog({ type: "changes", runId: run.id })}>
          {toReview ? "Review the changes" : "Show the changes"}
        </Button>
      </div>
      {isPaperReport(report) ? <PaperReportView r={report} /> : <p className="text-muted">Loading the report…</p>}
    </section>
  );
}
