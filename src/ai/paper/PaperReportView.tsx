// The report of a paper run: what to fill in and check first, then what was
// written, the facts with their places, figures, references, what was left out.

import type { ReactNode } from "react";
import { Glyph } from "../../components/icons";
import type { PaperReport } from "./paperTypes";

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="mt-4">
      <h3 className="mb-1 text-base font-semibold text-strong">{title}</h3>
      {children}
    </section>
  );
}

function Lines({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5">
      {items.map((t, i) => (
        <li key={i} className="break-words">
          {t}
        </li>
      ))}
    </ul>
  );
}

const SECTION_STATE = { done: "Written", gaps: "Written, with places to fill in", missing: "Not written" } as const;

export function PaperReportView({ r }: { r: PaperReport }) {
  const { sections = [], facts = [], figures = [], references = [], tbd = [], unverified = [], skipped = [], warnings = [], compile } = r;
  return (
    <div className="text-sm select-text">
      {r.summary && <p className="leading-[1.45]">{r.summary}</p>}
      {compile && (
        <p className="mt-1 flex items-start gap-1.5">
          <Glyph name={compile.ok ? "check" : "warning"} size={14} className={`mt-0.5 ${compile.ok ? "text-success" : "text-warning"}`} />
          <span>{compile.ok ? "It compiles." : compile.ok === false ? "It doesn't compile yet." : "It wasn't compiled."}</span>
        </p>
      )}
      {compile && !compile.ok && compile.text && <pre className="mt-1 max-h-48 overflow-auto font-mono text-xs whitespace-pre-wrap text-muted">{compile.text}</pre>}
      {tbd.length > 0 && (
        <Part title="For you to fill in">
          <Lines items={tbd.map((t) => `${t.section}: ${t.text}`)} />
        </Part>
      )}
      {unverified.length > 0 && (
        <Part title="Check these">
          <Lines items={unverified} />
        </Part>
      )}
      {sections.length > 0 && (
        <Part title="Sections">
          <ul>
            {sections.map((s) => (
              <li key={s.id} className="flex gap-3 border-t border-border py-1">
                <span className="min-w-0 flex-1 truncate">{s.title}</span>
                <span className={s.state === "done" ? "text-muted" : "text-warning"}>{SECTION_STATE[s.state]}</span>
                <span className="w-20 text-right text-muted tabular-nums">{s.words} words</span>
              </li>
            ))}
          </ul>
        </Part>
      )}
      {facts.length > 0 && (
        <Part title="Facts used">
          <ul>
            {facts.map((f) => (
              <li key={f.id} className="border-t border-border py-1">
                <span className="flex gap-3">
                  <span className="min-w-0 flex-1 break-words">{f.label}</span>
                  <span className="tabular-nums">{f.value}</span>
                </span>
                <span className="block text-xs break-words text-muted">
                  {f.source}. In {f.places.join(", ")}.
                </span>
              </li>
            ))}
          </ul>
        </Part>
      )}
      {figures.length > 0 && (
        <Part title="Figures and tables">
          <Lines items={figures.map((f) => `${f.caption}: ${f.placed ? f.source : "left out"}`)} />
        </Part>
      )}
      {references.length > 0 && (
        <Part title="References added">
          <p className="mb-1 text-muted">Each one exists in the service its number points to. Read them before you cite them.</p>
          <Lines items={references.map((x) => `${x.title}${x.year ? ` (${x.year})` : ""}, ${x.id}. ${x.why}${x.cited ? "" : " (not cited)"}`)} />
        </Part>
      )}
      {r.editorNotes && (
        <Part title="From the last reading">
          <p className="break-words whitespace-pre-wrap">{r.editorNotes}</p>
        </Part>
      )}
      {skipped.length + warnings.length > 0 && (
        <Part title="Left out, or worth knowing">
          <Lines items={[...skipped, ...warnings]} />
        </Part>
      )}
    </div>
  );
}
