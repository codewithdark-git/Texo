// The headings of the file in front, one row each; the row of the heading the
// cursor is under is marked.
import { revealLine } from "./EditorPane";
import { useWorkspace } from "./store";
import { hasOutline, headingAt, useOutline } from "./useOutline";
import { SectionHeader, noteClass, rowClass, selectedRowClass } from "./views/ViewHeader";

export function Outline({ open = true, onToggle }: { open?: boolean; onToggle?: () => void }) {
  const active = useWorkspace((s) => s.active);
  const cursorLine = useWorkspace((s) => s.cursor?.line ?? 0);
  const items = useOutline();
  const current = headingAt(items, cursorLine);
  const minLevel = Math.min(...items.map((i) => i.level));

  return (
    <div className={`flex min-h-0 flex-col ${open ? "flex-1" : "shrink-0"}`}>
      <SectionHeader title="Outline" open={open} onToggle={onToggle} />
      {open && (
        <div className="min-h-0 flex-1 overflow-auto pb-1">
          {items.length === 0 ? (
            <p className={noteClass}>{hasOutline(active) ? "No headings in this file yet." : "Open a .tex or .md file to see its outline."}</p>
          ) : (
            items.map((item, i) => (
              <button
                key={`${item.line}-${i}`}
                type="button"
                aria-current={i === current ? "location" : undefined}
                onClick={() => revealLine(item.line)}
                style={{ paddingLeft: 20 + (item.level - minLevel) * 12 }}
                className={`pr-2 ${i === current ? selectedRowClass : rowClass}`}
                title={`${item.title} (line ${item.line})`}
              >
                <span className="truncate">{item.title}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
