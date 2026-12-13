// The editor's tab strip: the open files, then the tabs that aren't files
// (Chat, Settings, Papers, a background task), all in one tablist. A click (or
// Enter) shows a tab; the arrow keys, Home and End move between them;
// middle-click, Delete or the cross closes one.
import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from "react";
import { FileIcon, X } from "../components/icons";
import { nextIndex, useIndicator } from "../components/ui/Tabs";
import { AI_TAB_PANEL_ID, AiTabLabel, aiTabDomId, aiTabLabel, closeAiTab } from "../ai/tabs/AiTabView";
import { stripTabs, useAiTabs, type AiTabId, type StripTab } from "../ai/tabs/aiTabsStore";
import { useRuns } from "../ai/agents/runsStore";
import { baseName } from "./paths";
import { focusLost, holdTabFocus, releaseTabFocus } from "./tabFocus";
import { useWorkspace } from "./store";

const TAB =
  "group relative flex h-8 max-w-56 shrink-0 cursor-default items-center gap-1.5 rounded-md pr-1 pl-2.5 text-sm hover:text-text";
/** A line slides under the tab in front. */
const tabTone = (selected: boolean) => (selected ? "text-strong" : "text-muted hover:bg-surface-2");
const fileTabId = (i: number) => `editor-tab-file-${i}`;

export const SELECTED_TAB = "[data-editor-tabs] [role=tab][aria-selected=true]";

/**
 * After a tab closes, keeps the keyboard in the strip: if focus was lost
 * (the closed tab, or the AI tab's content, left the page), the tab now in
 * front takes it. Focus that went somewhere else, a save prompt say, stays.
 */
export function focusSelectedTab() {
  requestAnimationFrame(() => {
    if (!focusLost()) return;
    document.querySelector<HTMLElement>(SELECTED_TAB)?.focus();
  });
}

export function TabBar() {
  const { tabs, active, status, openFile, closeTab } = useWorkspace();
  const aiTabs = useAiTabs((s) => s.tabs);
  const aiActive = useAiTabs((s) => s.active);
  const runs = useRuns((s) => s.runs);
  const list = useRef<HTMLDivElement>(null);
  const all = stripTabs(tabs, aiTabs);
  const line = useIndicator(list, [active, aiActive, tabs, aiTabs, runs]);

  // The tab in front is always in view, however many there are.
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, aiActive, all.length]);

  // Empty, it still lines up with the PDF's strip beside it.
  if (all.length === 0) return <div className="h-10 shrink-0 border-b border-border" />;

  // Show the folder too when two open files share a name.
  const names = tabs.map(baseName);
  const label = (path: string, i: number) => (names.indexOf(names[i]) !== names.lastIndexOf(names[i]) ? path : names[i]);

  const isSelected = (t: StripTab) => (t.kind === "ai" ? t.id === aiActive : !aiActive && t.path === active);
  const show = (t: StripTab) => {
    if (t.kind === "ai") useAiTabs.getState().activate(t.id);
    // Showing a file puts it in front of any AI tab.
    else void openFile(t.path);
  };
  const close = (t: StripTab) => {
    if (t.kind === "file") return void closeTab(t.path).then(focusSelectedTab);
    closeAiTab(t.id);
    focusSelectedTab();
  };
  const selected = Math.max(0, all.findIndex(isSelected));

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = all.findIndex((_, i) => list.current?.children[i] === document.activeElement);
    if (from < 0) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      releaseTabFocus();
      show(all[from]);
      return;
    }
    if (e.key === "Delete") {
      e.preventDefault();
      close(all[from]);
      return;
    }
    const to = nextIndex(e.key, from, all.length);
    if (to === null) return;
    e.preventDefault();
    // Showing the tab must not pull the keyboard into its editor.
    holdTabFocus();
    show(all[to]);
    (list.current?.children[to] as HTMLElement | undefined)?.focus();
  };

  const closeButton = (name: string, t: StripTab, dirty: boolean | undefined, sel: boolean) => (
    <button
      type="button"
      tabIndex={-1}
      aria-label={`Close ${name}`}
      onClick={(e) => {
        e.stopPropagation();
        close(t);
      }}
      className="relative flex size-5 shrink-0 items-center justify-center rounded-sm hover:bg-surface-2"
    >
      {dirty ? (
        <>
          <span className="size-2 rounded-full bg-current group-hover:hidden" />
          <X size={16} className="hidden group-hover:block" />
        </>
      ) : (
        <X size={16} className={sel ? "" : "invisible group-hover:visible group-focus-visible:visible"} />
      )}
    </button>
  );

  return (
    <div className="flex h-10 shrink-0 border-b border-border px-1.5">
      <div ref={list} role="tablist" aria-label="Open tabs" data-editor-tabs="" onKeyDown={onKeyDown} onWheel={(e) => {
          // No room for a scrollbar here: the wheel moves the strip sideways.
          if (!e.shiftKey && e.deltaY) e.currentTarget.scrollLeft += e.deltaY;
        }} className="relative flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]">
        {all.map((t, i) => {
          const sel = isSelected(t);
          const common = {
            role: "tab",
            "aria-selected": sel,
            "data-selected": sel || undefined,
            tabIndex: i === selected ? 0 : -1,
            onClick: () => {
              releaseTabFocus();
              show(t);
            },
            onAuxClick: (e: MouseEvent) => e.button === 1 && close(t),
          } as const;
          if (t.kind === "file") {
            const fi = tabs.indexOf(t.path);
            return (
              <div key={`f:${t.path}`} id={fileTabId(fi)} title={t.path} {...common} className={`${TAB} ${tabTone(sel)}`}>
                <FileIcon path={t.path} />
                <span className="truncate">{label(t.path, fi)}</span>
                {closeButton(baseName(t.path), t, status[t.path]?.dirty, sel)}
              </div>
            );
          }
          const name = aiTabName(t.id, runs);
          return (
            <div
              key={`a:${t.id}`}
              id={aiTabDomId(t.id)}
              title={name}
              aria-controls={sel ? AI_TAB_PANEL_ID : undefined}
              {...common}
              className={`${TAB} ${tabTone(sel)}`}
            >
              <AiTabLabel id={t.id} />
              {closeButton(name, t, false, sel)}
            </div>
          );
        })}
        <span aria-hidden="true" style={line} className="texo-indicator pointer-events-none absolute bottom-0 left-0 h-0.5 rounded-full bg-accent" />
      </div>
    </div>
  );
}

function aiTabName(id: AiTabId, runs: ReturnType<typeof useRuns.getState>["runs"]): string {
  return aiTabLabel(id, id.startsWith("run:") ? runs[id.slice(4)] : undefined);
}
