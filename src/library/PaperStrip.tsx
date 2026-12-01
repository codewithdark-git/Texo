// The papers an agent step found (`step.data.papers`).
// A compact list: the first few papers with their year, citations and
// whether they are already saved or cited; a click opens the paper in the
// Papers editor tab. Anything that isn't a paper is skipped.
import { ChevronDown, FileText } from "../components/icons";
import { useState } from "react";
import { authorLine, isLibraryPaper, isUnsavedPaper, type LibraryPaper } from "../lib/libraryApi";
import { openPapersTab } from "../ai/tabs/aiTabsStore";
import { Badge, formatCount, paperBadges } from "./PaperCard";
import { useLibrary } from "./libraryStore";

/** Papers shown before "Show n more". */
export const STRIP_SHOWN = 3;

/** The papers in a step's data, at most ten. */
export function stripPapers(papers: unknown[]): LibraryPaper[] {
  return (Array.isArray(papers) ? papers : []).filter(isLibraryPaper).slice(0, 10);
}

/** Opens a paper's details in the Papers editor tab, opening the tab or bringing it forward. */
export function openInLibrary(paper: LibraryPaper) {
  openPapersTab();
  if (isUnsavedPaper(paper)) useLibrary.getState().openDetail(paper);
  else void useLibrary.getState().openDetailById(paper.uid);
}

const STRIP_BADGES = new Set(["saved", "project", "oa", "preprint"]);

export function PaperStrip({ papers }: { papers: unknown[] }) {
  const [all, setAll] = useState(false);
  const items = stripPapers(papers);
  if (items.length === 0) return null;
  const shown = all ? items : items.slice(0, STRIP_SHOWN);
  const more = items.length - shown.length;
  return (
    <div className="mt-1.5">
      <ul aria-label="Papers found" className="flex flex-col">
        {shown.map((p) => {
          const badges = paperBadges(p).filter((b) => STRIP_BADGES.has(b.id));
          const meta = [authorLine(p.authors), p.year ? String(p.year) : null, p.citations ? `${formatCount(p.citations)} citations` : null].filter(Boolean).join(" · ");
          return (
            <li key={p.uid}>
              <button
                type="button"
                onClick={() => openInLibrary(p)}
                title="Open in Papers"
                className="flex w-full items-start gap-2 rounded-sm px-1 py-0.5 text-left hover:bg-surface-2"
              >
                <FileText size={13} className="mt-0.5 shrink-0 text-muted" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px]">{p.title || "Untitled"}</span>
                  <span className="block truncate text-xs text-muted">{meta}</span>
                  {badges.length > 0 && (
                    <span className="flex flex-wrap gap-x-3">
                      {badges.map((b) => (
                        <Badge key={b.id} badge={b} />
                      ))}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {more > 0 && (
        <button type="button" onClick={() => setAll(true)} className="mt-1 inline-flex items-center gap-1 rounded px-1 text-xs text-muted hover:text-text">
          <ChevronDown size={12} /> Show {more} more
        </button>
      )}
    </div>
  );
}
