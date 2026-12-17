// The column of views at the window's left edge. It always shows, whatever is
// folded or squeezed out, so Support Texo at its foot is always on screen too.
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { Glyph, type GlyphName } from "../components/icons";
import { Tooltip } from "../components/ui/Tooltip";
import { SupportActivityButton } from "../components/SupportDialog";
import { formatKeys } from "../commands/registry";
import { KEYS } from "../commands/shortcuts";
import { useUi } from "../ui";
import { keysOfView, VIEW_TITLES } from "./commands";
import { openPaperTab } from "../ai/paper/openPaper";
import { useAiTabs } from "../ai/tabs/aiTabsStore";
import { VIEWS, type View } from "./layoutStore";

const ICONS: Record<View, GlyphName> = {
  explorer: "files",
  search: "search",
  history: "history",
  papers: "library",
  tasks: "tasklist",
  extensions: "extensions",
};

/** The button a key moves to from `at` among `count`, or null. Both ends go round. */
export function activityKey(key: string, at: number, count: number): number | null {
  if (key === "ArrowDown") return (at + 1) % count;
  if (key === "ArrowUp") return (at - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

interface ActivityBarProps {
  /** The view on screen, or null while the side bar is hidden. */
  shown: View | null;
  onView: (view: View) => void;
  /** Tasks at work, waiting for you, or finished since you last looked. */
  tasks: number;
}

export function ActivityBar({ shown, onView, tasks }: ActivityBarProps) {
  const root = useRef<HTMLElement>(null);
  const paper = useAiTabs((s) => s.active === "paper");

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
    const all = [...(root.current?.querySelectorAll<HTMLElement>("button") ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = at < 0 ? null : activityKey(e.key, at, all.length);
    if (to === null) return;
    e.preventDefault();
    all[to].focus();
  };

  const at = shown ? VIEWS.indexOf(shown) : -1;

  return (
    <nav ref={root} aria-label="Views" onKeyDown={onKeyDown} className="flex w-[52px] shrink-0 flex-col justify-between bg-top pb-1">
      <div className="relative flex flex-col items-center">
        {/* Slides to the view you pick. */}
        <span
          aria-hidden="true"
          style={{ transform: `translateY(${Math.max(0, at) * 44}px)` }}
          className={`texo-indicator pointer-events-none absolute top-0.5 left-1.5 size-10 rounded-lg bg-top-hover before:absolute before:top-2.5 before:bottom-2.5 before:-left-1.5 before:w-[3px] before:rounded-r-full before:bg-top-accent ${at < 0 ? "opacity-0" : ""}`}
        />
        {VIEWS.map((view) => (
          <ViewButton key={view} view={view} on={shown === view} onClick={() => onView(view)} count={view === "tasks" ? tasks : 0} />
        ))}
        {/* Not a view: it opens the page in the editor. */}
        <div className="mt-1 border-t border-top-dim/40 pt-1">
          <ActivityButton label="Write a paper" on={paper} onClick={openPaperTab}>
            <Glyph name="edit" size={22} filled={paper} />
          </ActivityButton>
        </div>
      </div>
      <div className="flex flex-col items-center">
        <SupportActivityButton />
        <ActivityButton label="Settings" keys={KEYS["app.settings"]} onClick={() => useUi.getState().openSettings()}>
          <Glyph name="settings-gear" size={22} />
        </ActivityButton>
      </div>
    </nav>
  );
}

function ViewButton({ view, on, onClick, count }: { view: View; on: boolean; onClick: () => void; count: number }) {
  return (
    <ActivityButton label={VIEW_TITLES[view]} name={count > 0 ? `${VIEW_TITLES[view]}, ${count}` : undefined} keys={keysOfView(view)} on={on} onClick={onClick}>
      <Glyph name={ICONS[view]} size={22} filled={on} />
      {count > 0 && (
        <span aria-hidden="true" className="texo-pop absolute top-1 right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-top-accent px-1 text-[10px] leading-none font-semibold text-top-accent-ink">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </ActivityButton>
  );
}

interface ActivityButtonProps {
  label: string;
  /** Read out instead of the label, when there is more to say. */
  name?: string;
  keys?: string;
  on?: boolean;
  onClick: () => void;
  children: ReactNode;
}

function ActivityButton({ label, name = label, keys, on, onClick, children }: ActivityButtonProps) {
  return (
    <Tooltip content={label} shortcut={formatKeys(keys) || undefined} side="right">
      <button
        type="button"
        aria-label={name}
        aria-current={on ? "page" : undefined}
        onClick={onClick}
        className={`relative grid h-11 w-11 place-items-center rounded-lg ${on ? "text-top-ink" : "text-top-dim hover:text-top-ink"}`}
      >
        {children}
      </button>
    </Tooltip>
  );
}
