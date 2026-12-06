// The Review view: a reviewer run's report. The area chair's summary and
// decision, the score table with the spread between reviewers, the automatic
// checks, then each reviewer's review. Weaknesses jump to their file:line and
// can be handed to a background task. The report can be saved as Markdown or
// LaTeX, or added to the project as review.tex / review.md.

import { createContext, useContext, useEffect, useState } from "react";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { isOpenableLink } from "../chat/markdown";
import {
  AlertTriangle,
  ChevronDown,
  ClipboardCopy,
  Codicon,
  ExternalLink,
  FileDown,
  FilePlus2,
  Loader2,
} from "../../components/icons";
import { Button, Modal } from "../../components/Dialog";
import { api, errorText } from "../../lib/api";
import { agentsApi, type AgentRun } from "../../lib/agentsApi";
import { agentUiApi, type ReviewExportFormat } from "../../lib/agentUiApi";
import { isReviewReport, reviewApi, scoreText, type Review, type ReviewReport, type Rubric, type VenuePreset, type Weakness } from "../../lib/reviewApi";
import { toast } from "../../ui";
import { revealSource } from "../../workspace/EditorPane";
import { useWorkspace } from "../../workspace/store";
import { startRun } from "../agents/actions";
import { InlineConfirm } from "../settings/InlineConfirm";
import { ChecklistView } from "./ChecklistView";
import {
  confidenceText,
  decisionTone,
  exportFileName,
  findPreset,
  fixPrompt,
  fixTitle,
  locationText,
  reportCounts,
  reportNotes,
  scoreRows,
  sortedWeaknesses,
  spreadText,
} from "./reviewLogic";

export interface ReviewReportViewProps {
  /** The project folder the review belongs to (jumps, fixes and "add to project" use it). */
  project: string;
  report: ReviewReport;
  /** The rubric the run used (score names and labels); default: the venue preset's. */
  rubric?: Rubric | null;
  /** Called after a click jumped to a place in the editor (a dialog closes itself). */
  onJump?: () => void;
}

/** The rubric a reviewer run used, from its options (`extra.review.rubric`). */
export function runRubric(run: Pick<AgentRun, "options"> | null | undefined): Rubric | null {
  const extra = run?.options?.extra as { review?: { rubric?: Rubric }; rubric?: Rubric } | undefined;
  const r = extra?.review?.rubric ?? extra?.rubric;
  return r && Array.isArray(r.scores) && r.scores.length ? r : null;
}

let presetCache: Promise<VenuePreset[]> | null = null;
function loadPresets(): Promise<VenuePreset[]> {
  presetCache ??= reviewApi.presets().catch((err) => {
    presetCache = null;
    throw err;
  });
  return presetCache;
}

const heading = "text-[13px] font-semibold text-strong";

const JumpDone = createContext<(() => void) | undefined>(undefined);

/** Shows file:line in the editor, then tells the host (e.g. to close its dialog). */
function useJump() {
  const done = useContext(JumpDone);
  return (file: string, line: number) => {
    void revealSource(file, line);
    done?.();
  };
}

export function ReviewReportView({ onJump, ...props }: ReviewReportViewProps) {
  return (
    <JumpDone.Provider value={onJump}>
      <ReportBody {...props} />
    </JumpDone.Provider>
  );
}

function ReportBody({ project, report, rubric: given }: Omit<ReviewReportViewProps, "onJump">) {
  const jump = useJump();
  const [preset, setPreset] = useState<VenuePreset | undefined>();
  useEffect(() => {
    let live = true;
    loadPresets().then(
      (ps) => live && setPreset(findPreset(ps, report.venue)),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [report.venue]);

  const rubric = given ?? preset?.rubric ?? null;
  const venueName = preset?.name ?? report.venue;
  const rows = scoreRows(report, rubric);
  const counts = reportCounts(report);
  const notes = reportNotes(report);
  const meta = report.meta;
  const tone = decisionTone(meta?.decision ?? "");
  const toneCls = { good: "text-success", bad: "text-danger", mixed: "text-warning", none: "" }[tone];

  return (
    <div className="space-y-5 text-[13px] leading-[1.45]">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <div>Review for {venueName}</div>
          <div className="text-xs text-muted">
            {counts.reviewers} reviewer{counts.reviewers === 1 ? "" : "s"}, {counts.major} major and {counts.minor} minor point
            {counts.major + counts.minor === 1 ? "" : "s"}, {counts.questions} question{counts.questions === 1 ? "" : "s"}
          </div>
        </div>
        <ExportMenu project={project} report={report} />
      </div>

      {notes.length > 0 && (
        <div className="space-y-1">
          {notes.map((n) => (
            <p key={n} className="flex gap-1.5">
              <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warning" /> {n}
            </p>
          ))}
        </div>
      )}

      {meta && (
        <section aria-label="Area chair summary">
          <div className="mb-1 flex flex-wrap items-baseline gap-2">
            <h3 className={heading}>Area chair</h3>
            {meta.decision && <span className={toneCls}>{meta.decision}</span>}
          </div>
          {meta.summary && <p className="whitespace-pre-wrap select-text">{meta.summary}</p>}
          <PointList title="Must fix" items={meta.mustFix} project={project} from="Area chair" venue={venueName} strong />
          <PointList title="Nice to fix" items={meta.niceToFix} project={project} from="Area chair" venue={venueName} />
          {meta.consensus.length > 0 && <Bullets title="The reviewers agree" items={meta.consensus} />}
          {meta.disagreements.length > 0 && <Bullets title="The reviewers disagree" items={meta.disagreements} warn />}
        </section>
      )}

      {rows.length > 0 && (
        <section aria-label="Scores">
          <h3 className={`mb-1 ${heading}`}>Scores</h3>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead className="text-muted">
                <tr>
                  <th className="h-[22px] border-b border-border pr-3 text-left font-normal">Score</th>
                  {report.reviews.map((r, i) => (
                    <th key={i} className="h-[22px] border-b border-border pr-3 text-left font-normal">
                      {r.persona || `Reviewer ${i + 1}`}
                    </th>
                  ))}
                  <th className="h-[22px] border-b border-border pr-3 text-left font-normal">Spread</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b border-border">
                    <td className="py-1 pr-3" title={row.scale?.description}>
                      {row.name}
                      {row.scale && <span className="text-muted"> ({row.scale.min}–{row.scale.max})</span>}
                    </td>
                    {row.values.map((v, i) => (
                      <td key={i} className="py-1 pr-3 tabular-nums" title={v != null ? scoreText(row.scale, v) : undefined}>
                        {v ?? "–"}
                      </td>
                    ))}
                    <td className="py-1 pr-3">
                      {spreadText(row.spread)}
                      {row.disagree && (
                        <span className="ml-1.5 inline-flex items-center gap-1 text-warning" title="The reviewers' scores are far apart.">
                          <AlertTriangle size={14} /> far apart
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {(report.checklist ?? []).length > 0 && (
        <section aria-label="Automatic checks">
          <h3 className={`mb-1 ${heading}`}>Automatic checks</h3>
          <ChecklistView checks={report.checklist ?? []} onJump={jump} />
        </section>
      )}

      <section aria-label="Reviews">
        <h3 className={heading}>Reviews</h3>
        {report.reviews.map((r, i) => (
          <ReviewCard key={i} index={i} review={r} rubric={rubric} project={project} venue={venueName} />
        ))}
        {report.reviews.length === 0 && <p className="text-xs text-muted">No reviewer handed in a review.</p>}
      </section>

      {(report.references ?? []).length > 0 && (
        <section aria-label="Related papers">
          <h3 className={`mb-1 ${heading}`}>Related papers the reviewers found</h3>
          <ul className="space-y-1.5">
            {(report.references ?? []).map((ref, i) => {
              // The model wrote these: only web links open, and ids are encoded.
              const link = isOpenableLink(ref.url ?? null)
                ? ref.url
                : ref.doi
                  ? `https://doi.org/${encodeURI(ref.doi.trim())}`
                  : ref.arxivId
                    ? `https://arxiv.org/abs/${encodeURIComponent(ref.arxivId.trim())}`
                    : null;
              return (
                <li key={i} className="select-text">
                  <span className="text-strong">{ref.title}</span>
                  {[ref.authors, ref.venue, ref.year].filter(Boolean).length > 0 && (
                    <span className="text-muted">. {[ref.authors, ref.venue, ref.year].filter(Boolean).join(", ")}</span>
                  )}
                  {link && (
                    <button type="button" className="ml-1.5 inline-flex items-center gap-0.5 text-accent hover:underline" onClick={() => void openUrl(link)}>
                      <ExternalLink size={14} /> open
                    </button>
                  )}
                  {ref.note && <div className="text-muted">{ref.note}</div>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

function Bullets({ title, items, warn }: { title: string; items: string[]; warn?: boolean }) {
  return (
    <div className="mt-3">
      <div className="mb-1 flex items-center gap-1.5 text-strong">
        {warn && <AlertTriangle size={14} className="text-warning" />}
        {title}
      </div>
      <ul className="list-disc space-y-0.5 pl-5 select-text">
        {items.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ul>
    </div>
  );
}

function PointList({
  title,
  items,
  project,
  from,
  venue,
  strong,
}: {
  title: string;
  items: string[];
  project: string;
  from: string;
  venue: string;
  strong?: boolean;
}) {
  const clean = items.filter((t) => t.trim());
  if (!clean.length) return null;
  return (
    <div className="mt-3">
      <div className={`mb-1 ${strong ? "text-strong" : "text-muted"}`}>{title}</div>
      <ul className="space-y-1">
        {clean.map((t, i) => (
          <li key={i} className="flex items-start gap-2">
            <span className="mt-[7px] size-1 shrink-0 rounded-full bg-current" />
            <span className="min-w-0 flex-1 select-text">{t}</span>
            <FixButton project={project} point={{ text: t }} from={from} venue={venue} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReviewCard({ index, review, rubric, project, venue }: { index: number; review: Review; rubric: Rubric | null; project: string; venue: string }) {
  const [open, setOpen] = useState(true);
  const name = review.persona || `Reviewer ${index + 1}`;
  const confidence = confidenceText(review, rubric);
  const scores = Object.entries(review.scores ?? {});
  return (
    <article className="border-b border-border">
      <button type="button" className="flex h-7 w-full items-center gap-1 text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Codicon name={open ? "chevron-down" : "chevron-right"} className="text-muted" />
        <span className="shrink-0 pr-1">{name}</span>
        <span className="min-w-0 flex-1 truncate text-muted">
          {scores.map(([id, v]) => `${rubric?.scores.find((s) => s.id === id)?.name ?? id} ${v}`).join(", ")}
          {confidence ? `, confidence ${confidence}` : ""}
        </span>
      </button>
      {open && (
        <div className="space-y-3 pb-3 pl-5">
          {review.summary && <p className="whitespace-pre-wrap select-text">{review.summary}</p>}
          {review.strengths.length > 0 && (
            <div>
              <div className="mb-1 text-strong">Strengths</div>
              <ul className="list-disc space-y-0.5 pl-5 select-text">
                {review.strengths.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>
          )}
          {review.weaknesses.length > 0 && (
            <div>
              <div className="mb-1 text-strong">Weaknesses</div>
              <ul className="space-y-1.5">
                {sortedWeaknesses(review.weaknesses).map((w, i) => (
                  <WeaknessRow key={i} w={w} project={project} from={name} venue={venue} />
                ))}
              </ul>
            </div>
          )}
          {review.questions.length > 0 && (
            <div>
              <div className="mb-1 text-strong">Questions for the authors</div>
              <ol className="list-decimal space-y-0.5 pl-5 select-text">
                {review.questions.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ol>
            </div>
          )}
          {scores.length > 0 && (
            <ul className="text-muted">
              {scores.map(([id, v]) => {
                const scale = rubric?.scores.find((s) => s.id === id);
                return (
                  <li key={id} title={scale?.description}>
                    {scale?.name ?? id}: {scoreText(scale, v)}
                  </li>
                );
              })}
              {confidence && <li>Confidence: {confidence}</li>}
            </ul>
          )}
        </div>
      )}
    </article>
  );
}

function WeaknessRow({ w, project, from, venue }: { w: Weakness; project: string; from: string; venue: string }) {
  const jump = useJump();
  const where = locationText(w.file, w.line);
  return (
    <li className="flex items-start gap-2">
      <span className={`w-10 shrink-0 ${w.severity === "major" ? "text-danger" : "text-muted"}`}>{w.severity === "major" ? "Major" : "Minor"}</span>
      <div className="min-w-0 flex-1">
        <p className="select-text">{w.text}</p>
        {where && (
          <button
            type="button"
            className="text-accent hover:underline"
            title="Show this place in the editor"
            onClick={() => jump(w.file!, w.line ?? 1)}
          >
            {where}
          </button>
        )}
      </div>
      <FixButton project={project} point={w} from={from} venue={venue} />
    </li>
  );
}

/** Starts a background task that addresses the point; its changes wait for review. */
function FixButton({ project, point, from, venue }: { project: string; point: { text: string; file?: string | null; line?: number | null }; from: string; venue: string }) {
  const [state, setState] = useState<"idle" | "starting" | "started">("idle");
  const start = async () => {
    if (state !== "idle") return;
    setState("starting");
    // startRun sends the unsaved buffers, notes the run and opens its tab; it shows its own error.
    const runId = await startRun(project, {
      kind: "task",
      prompt: fixPrompt(point, from, venue),
      options: { title: fixTitle(point.text) },
    });
    if (!runId) {
      setState("idle");
      return;
    }
    setState("started");
    toast("Started in its own tab. The changes wait for your review.", "success");
  };
  return (
    <button
      type="button"
      disabled={state !== "idle"}
      onClick={() => void start()}
      title="Start a background task that changes the paper to address this point. You review the changes before anything is saved."
      className="inline-flex shrink-0 items-center gap-1 text-accent enabled:hover:underline disabled:opacity-60"
    >
      {state === "starting" && <Loader2 size={14} className="animate-spin" />}
      {state === "started" ? "Started" : "Fix this"}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

function ExportMenu({ project, report }: { project: string; report: ReviewReport }) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState<ReviewExportFormat | null>(null);
  const projectName = useWorkspace((s) => s.project?.name ?? null);
  const files = useWorkspace((s) => s.files);

  const saveAs = async (format: ReviewExportFormat) => {
    setOpen(false);
    const dest = await saveDialog({
      title: format === "md" ? "Save the review as Markdown" : "Save the review as LaTeX",
      defaultPath: exportFileName(projectName, format),
      filters: [format === "md" ? { name: "Markdown", extensions: ["md"] } : { name: "LaTeX", extensions: ["tex"] }],
    });
    if (!dest) return;
    try {
      await agentUiApi.saveReviewAs(report, format, dest);
      toast("Review saved.", "success");
    } catch (err) {
      toast(errorText(err), "error");
    }
  };

  const copy = async () => {
    setOpen(false);
    try {
      await navigator.clipboard.writeText(await agentUiApi.renderReview(report, "md"));
      toast("The review is copied as Markdown.", "success");
    } catch (err) {
      toast(errorText(err), "error");
    }
  };

  const addFile = async (format: ReviewExportFormat) => {
    const file = `review.${format}`;
    setAdding(null);
    const ws = useWorkspace.getState();
    if (ws.status[file]?.dirty) {
      toast(`${file} is open with unsaved changes. Save or close it first.`, "error");
      return;
    }
    try {
      await api.writeFile(project, file, await agentUiApi.renderReview(report, format));
      if (ws.project && ws.project.path === project) {
        await ws.refreshFiles();
        await ws.openFile(file);
      }
      toast(`${file} added to the project. Your history keeps the earlier version.`, "success");
    } catch (err) {
      toast(errorText(err), "error");
    }
  };

  const item = "group flex w-full items-center gap-2 rounded-[3px] px-2 py-1 text-left hover:bg-selected hover:text-selected-ink";
  return (
    <div className="relative">
      <Button onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open}>
        <FileDown size={14} /> Export <ChevronDown size={14} />
      </Button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onMouseDown={() => setOpen(false)} />
          <div role="menu" className="absolute right-0 z-20 mt-1 w-64 rounded-[4px] border border-border-strong bg-surface p-1 shadow-[var(--shadow-pop)]">
            <button role="menuitem" type="button" className={item} onClick={() => void saveAs("md")}>
              <FileDown className="text-muted group-hover:text-inherit" /> Save as Markdown…
            </button>
            <button role="menuitem" type="button" className={item} onClick={() => void saveAs("tex")}>
              <FileDown className="text-muted group-hover:text-inherit" /> Save as LaTeX…
            </button>
            <button role="menuitem" type="button" className={item} onClick={() => void copy()}>
              <ClipboardCopy className="text-muted group-hover:text-inherit" /> Copy as Markdown
            </button>
            <div className="my-1 border-t border-border" />
            <button
              role="menuitem"
              type="button"
              className={item}
              onClick={() => {
                setOpen(false);
                setAdding("tex");
              }}
            >
              <FilePlus2 className="text-muted group-hover:text-inherit" /> Add review.tex to the project…
            </button>
            <button
              role="menuitem"
              type="button"
              className={item}
              onClick={() => {
                setOpen(false);
                setAdding("md");
              }}
            >
              <FilePlus2 className="text-muted group-hover:text-inherit" /> Add review.md to the project…
            </button>
          </div>
        </>
      )}
      {adding && (
        <div className="absolute right-0 z-20 mt-1 w-80 bg-surface shadow-[var(--shadow-pop)] *:mt-0">
          <InlineConfirm
            message={
              files.some((f) => f.path === `review.${adding}`) ? (
                <>
                  The project already has <span className="font-mono">review.{adding}</span>. Replace it with this review? The earlier version stays in
                  your history, so you can restore it.
                </>
              ) : (
                <>
                  Save the review as <span className="font-mono">review.{adding}</span> in the project folder?
                </>
              )
            }
            confirmLabel={files.some((f) => f.path === `review.${adding}`) ? "Replace" : "Add"}
            onConfirm={() => void addFile(adding)}
            onCancel={() => setAdding(null)}
          />
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The dialog
// ---------------------------------------------------------------------------

export interface ReviewReportDialogProps {
  project: string;
  runId: string;
  onClose: () => void;
}

/** Loads a reviewer run and shows its report in a dialog. */
export function ReviewReportDialog({ project, runId, onClose }: ReviewReportDialogProps) {
  const [run, setRun] = useState<AgentRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    agentsApi.get(project, runId).then(
      (r) => live && setRun(r),
      (err) => live && setError(errorText(err)),
    );
    return () => {
      live = false;
    };
  }, [project, runId]);

  const report = run?.report;
  return (
    <Modal title={run?.title || "Review"} onClose={onClose} extraWide>
      {error ? (
        <p className="text-[13px] text-muted">The review couldn't be opened: {error}</p>
      ) : !run ? (
        <p className="flex items-center gap-2 text-[13px] text-muted">
          <Loader2 size={14} className="animate-spin" /> Opening the review…
        </p>
      ) : isReviewReport(report) ? (
        <ReviewReportView project={project} report={report} rubric={runRubric(run)} />
      ) : (
        <p className="text-[13px] text-muted">{run.error || "This run has no review report."}</p>
      )}
      <div className="mt-4 flex justify-end">
        <Button onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}
