// Papers in the side bar: the ones this project cites and the ones you saved,
// with a search over both. A paper opens in the Papers tab, where the full
// library, online search and citation checks are.
import { useEffect, useState } from "react";
import { openPapersTab } from "../../ai/tabs/aiTabsStore";
import { Codicon } from "../../components/icons";
import { Input } from "../../components/ui/Input";
import { SEARCH_DEBOUNCE_MS, searchArgs, useLibrary } from "../../library/libraryStore";
import { openInLibrary } from "../../library/PaperStrip";
import { errorText } from "../../lib/api";
import { authorLine, libraryApi, type LibraryPaper } from "../../lib/libraryApi";
import { IconButton, noteClass, rowClass, SectionHeader, ViewHeader } from "./ViewHeader";

export interface PaperSection {
  id: "cited" | "saved" | "other";
  title: string;
  papers: LibraryPaper[];
}

const isCited = (p: LibraryPaper) => !!p.inProject?.inBib;

/** The papers by section, each paper once. The rest of the library shows only while searching. */
export function paperSections(project: LibraryPaper[], saved: LibraryPaper[], found: LibraryPaper[]): PaperSection[] {
  const seen = new Set<string>();
  const take = (list: LibraryPaper[], keep: (p: LibraryPaper) => boolean) =>
    list.filter((p) => {
      if (seen.has(p.uid) || !keep(p)) return false;
      seen.add(p.uid);
      return true;
    });
  const sections: PaperSection[] = [
    { id: "cited", title: "Cited here", papers: take(project, isCited) },
    { id: "saved", title: "Saved, not cited", papers: take(saved, (p) => !isCited(p)) },
    { id: "other", title: "Also in your library", papers: take(found, (p) => !isCited(p)) },
  ];
  return sections.filter((s) => s.papers.length > 0);
}

interface Lists {
  project: LibraryPaper[];
  saved: LibraryPaper[];
  found: LibraryPaper[];
}

/** The two lists (and, while searching, the rest of the library), read again when the library changes. */
function usePapers(project: string, query: string): { lists: Lists | null; error: string | null } {
  const [lists, setLists] = useState<Lists | null>(null);
  const [error, setError] = useState<string | null>(null);
  const unavailable = useLibrary((s) => s.unavailable);
  // What changes when a paper is saved, removed, cited or checked anywhere in the app.
  const status = useLibrary((s) => s.status);
  const listed = useLibrary((s) => s.local);
  const busy = useLibrary((s) => Object.keys(s.busy).length > 0);

  useEffect(() => setLists(null), [project]);
  useEffect(() => {
    if (unavailable || busy) return;
    let live = true;
    const q = query.trim();
    const ask = (scope: "project" | "saved" | "all") => {
      const a = searchArgs(q, scope, project, {}, q ? "relevance" : "newest");
      return libraryApi.search(a.query, a.filters, a.sort, a.limit, 0).then((page) => page.items);
    };
    const timer = setTimeout(
      () => {
        Promise.all([ask("project"), ask("saved"), q ? ask("all") : Promise.resolve([])]).then(
          ([cited, saved, found]) => {
            if (!live) return;
            setLists({ project: cited, saved, found });
            setError(null);
          },
          (err) => live && setError(errorText(err)),
        );
      },
      q ? SEARCH_DEBOUNCE_MS : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [project, query, unavailable, status, listed, busy]);
  return { lists, error };
}

function PaperRow({ paper }: { paper: LibraryPaper }) {
  const title = paper.title || "Untitled";
  const key = paper.inProject?.citeKey;
  return (
    <li className="group relative">
      <button
        type="button"
        onClick={() => openInLibrary(paper)}
        title={[title, authorLine(paper.authors), paper.venue, key && `Cited as ${key}`].filter(Boolean).join("\n")}
        className={`gap-2 pr-3 pl-5 ${rowClass}`}
      >
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {paper.year && <span className={`shrink-0 text-xs text-muted tabular-nums ${key ? "group-focus-within:invisible group-hover:invisible" : ""}`}>{paper.year}</span>}
      </button>
      {key && (
        <IconButton
          label={`Copy \\cite{${key}}`}
          icon="copy"
          size={14}
          onClick={() => void useLibrary.getState().cite(paper)}
          className="absolute top-0 right-1.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
        />
      )}
    </li>
  );
}

export function PapersView({ project }: { project: string }) {
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState<Partial<Record<PaperSection["id"], boolean>>>({});
  const unavailable = useLibrary((s) => s.unavailable);
  const { lists, error } = usePapers(project, query);
  const lib = useLibrary.getState;
  useEffect(() => lib().listen(), [lib]);
  useEffect(() => lib().setProject(project), [lib, project]);

  const q = query.trim();
  const sections = lists ? paperSections(lists.project, lists.saved, lists.found) : [];
  const searchOnline = () => {
    lib().setQuery(q);
    lib().setOnline(true);
    openPapersTab();
  };

  return (
    <section aria-label="Papers" className="flex h-full min-h-0 flex-col">
      <ViewHeader title="Papers" actions={<IconButton label="Open the full library" icon="go-to-file" onClick={openPapersTab} />} />
      <div className="shrink-0 pr-2 pb-1.5 pl-5">
        <Input
          type="search"
          value={query}
          aria-label="Search your papers"
          placeholder="Search papers"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query) {
              e.stopPropagation();
              setQuery("");
            }
          }}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-[22px]">
        {unavailable ? (
          <p role="status" className="flex gap-2 px-5 py-1.5">
            <Codicon name="warning" className="mt-px text-warning" />
            <span>{unavailable}</span>
          </p>
        ) : error ? (
          <p role="alert" className="px-5 py-1.5 text-danger">
            {error}
          </p>
        ) : !lists ? (
          <p className={noteClass}>Loading papers…</p>
        ) : (
          <>
            {sections.map((s) => {
              const open = !closed[s.id];
              return (
                <section key={s.id} aria-label={s.title}>
                  <SectionHeader title={s.title} count={s.papers.length} open={open} onToggle={() => setClosed((c) => ({ ...c, [s.id]: open }))} />
                  {open && (
                    <ul>
                      {s.papers.map((p) => (
                        <PaperRow key={p.uid} paper={p} />
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
            {sections.length === 0 && (
              <p className={noteClass}>{q ? `Nothing in your library matches “${q}”.` : "No papers yet. The ones your .bib files cite and the ones you save show here."}</p>
            )}
          </>
        )}
        {q && (
          <button type="button" onClick={searchOnline} className={`gap-2 pr-3 pl-5 text-accent! ${rowClass}`}>
            <Codicon name="globe" />
            <span className="truncate">Search online for “{q}”</span>
          </button>
        )}
      </div>
    </section>
  );
}
