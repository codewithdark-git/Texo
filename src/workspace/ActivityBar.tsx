// The column of views at the window's left edge. It always shows, whatever is
// folded or squeezed out, so Support Texo at its foot is always on screen too.
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { Codicon, type CodiconName } from "../components/icons";
import { Tooltip } from "../components/ui/Tooltip";
import { SupportActivityButton } from "../components/SupportDialog";
import { formatKeys } from "../commands/registry";
import { KEYS } from "../commands/shortcuts";
import { useUi } from "../ui";
import { keysOfView, VIEW_TITLES } from "./commands";
import { VISIBLE_VIEWS, type View } from "./layoutStore";

const ICONS: Record<View, CodiconName> = {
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

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
    const all = [...(root.current?.querySelectorAll<HTMLElement>("button") ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = at < 0 ? null : activityKey(e.key, at, all.length);
    if (to === null) return;
    e.preventDefault();
    all[to].focus();
  };

  return (
    <nav ref={root} aria-label="Views" onKeyDown={onKeyDown} className="flex w-12 shrink-0 flex-col justify-between border-r border-border bg-surface">
      <div className="flex flex-col">
        {VISIBLE_VIEWS.map((view) => (
          <ViewButton key={view} view={view} on={shown === view} onClick={() => onView(view)} count={view === "tasks" ? tasks : 0} />
        ))}
      </div>
      <div className="flex flex-col">
        <SupportActivityButton />
        <ActivityButton label="Settings" keys={KEYS["app.settings"]} onClick={() => useUi.getState().openSettings()}>
          <Codicon name="settings-gear" size={24} />
        </ActivityButton>
      </div>
    </nav>
  );
}

function ViewButton({ view, on, onClick, count }: { view: View; on: boolean; onClick: () => void; count: number }) {
  return (
    <ActivityButton label={VIEW_TITLES[view]} name={count > 0 ? `${VIEW_TITLES[view]}, ${count}` : undefined} keys={keysOfView(view)} on={on} onClick={onClick}>
      <Codicon name={ICONS[view]} size={24} />
      {count > 0 && (
        <span aria-hidden="true" className="absolute right-1.5 bottom-2 grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] leading-none font-semibold text-accent-ink">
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
        className={`relative grid h-12 w-[47px] place-items-center ${on ? "text-strong shadow-[inset_2px_0_0_var(--accent)]" : "text-muted hover:text-strong"}`}
      >
        {children}
      </button>
    </Tooltip>
  );
}
