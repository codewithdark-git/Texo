// The panel under the editor and the PDF: what the last compile found, and
// what it wrote.
import { useRef, type KeyboardEvent } from "react";
import { nextIndex, panelId, tabId } from "../components/ui/Tabs";
import { formatKeys } from "../commands/registry";
import { KEYS } from "../commands/shortcuts";
import { useCompile } from "./compileStore";
import { PANEL_TABS, type PanelTab } from "./layoutStore";
import { OutputPanel } from "./views/OutputPanel";
import { ProblemsPanel } from "./views/ProblemsPanel";
import { IconButton } from "./views/ViewHeader";

const ID = "panel";
const TITLES: Record<PanelTab, string> = { problems: "Problems", output: "Output" };

interface BottomPanelProps {
  project: string;
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  onClose: () => void;
}

export function BottomPanel({ project, tab, onTab, onClose }: BottomPanelProps) {
  const row = useRef<HTMLDivElement>(null);
  const problems = useCompile((s) => s.result?.issues.length ?? 0);

  const onKeyDown = (e: KeyboardEvent) => {
    const to = nextIndex(e.key, PANEL_TABS.indexOf(tab), PANEL_TABS.length);
    if (to === null) return;
    e.preventDefault();
    onTab(PANEL_TABS[to]);
    row.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };

  return (
    <section aria-label="Panel" className="flex h-full min-h-0 flex-col border-t border-border bg-surface">
      <div className="flex h-[35px] shrink-0 items-center pr-2.5 pl-3">
        <div ref={row} role="tablist" aria-label="Panel" onKeyDown={onKeyDown} className="flex min-w-0 flex-1">
          {PANEL_TABS.map((t) => {
            const on = t === tab;
            return (
              <button
                key={t}
                id={tabId(ID, t)}
                type="button"
                role="tab"
                aria-selected={on}
                aria-controls={panelId(ID, t)}
                tabIndex={on ? 0 : -1}
                title={`${TITLES[t]} (${formatKeys(KEYS[`view.${t}`])})`}
                onClick={() => onTab(t)}
                className={`flex h-[35px] items-center gap-1.5 px-2 text-[13px] ${on ? "text-strong shadow-[inset_0_-1px_0_var(--accent)]" : "text-muted hover:text-text"}`}
              >
                {TITLES[t]}
                {t === "problems" && problems > 0 && <span className="text-xs text-muted tabular-nums">{problems}</span>}
              </button>
            );
          })}
        </div>
        <IconButton label="Close the panel" icon="close" onClick={onClose} />
      </div>
      {PANEL_TABS.map((t) => (
        // Both stay, so the filter, the folds and the scroll survive a look at the other.
        <div key={t} id={panelId(ID, t)} role="tabpanel" aria-labelledby={tabId(ID, t)} className={t === tab ? "flex min-h-0 flex-1" : "hidden"}>
          {t === "problems" ? <ProblemsPanel project={project} /> : <OutputPanel />}
        </div>
      ))}
    </section>
  );
}
