// On Windows the app draws the window's own bar, so it takes the look's colours
// like everything else (the system's bar is off: tauri.windows.conf.json).
// The three buttons float over the top right corner, above dialogs and crash
// screens alike, so the window can always be hidden and closed. A bar under
// them leaves room with `CONTROLS_ROOM` and moves the window with `DRAG`.
import { useEffect, useState, type ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";

export const DRAWS_WINDOW_BAR = navigator.userAgent.includes("Windows");

/** On the parts of a bar that move the window (and maximize it, double-clicked). It doesn't reach their children. */
export const DRAG = { "data-tauri-drag-region": "" };

export const CONTROLS_ROOM = DRAWS_WINDOW_BAR ? { paddingRight: 140 } : undefined;

function ControlButton({ label, onClick, close = false, children }: { label: string; onClick: () => void; close?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      title={label}
      // The keyboard stays where it was.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="group grid h-[46px] w-11 place-items-center text-top-dim"
    >
      <span
        className={`grid size-[30px] place-items-center rounded-md ${
          close ? "group-hover:bg-[#c4342b] group-hover:text-white group-active:bg-[#a32a22]" : "group-hover:bg-top-hover group-hover:text-top-ink group-active:opacity-70"
        }`}
      >
        <svg width={12} height={12} viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {children}
        </svg>
      </span>
    </button>
  );
}

/** Minimize, maximize or restore, and close. Closing asks first, as Alt+F4 does (closing/closeGuard.ts). */
export function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    if (!DRAWS_WINDOW_BAR) return;
    const win = getCurrentWindow();
    const look = () =>
      void win.isMaximized().then(
        (m) => setMaximized(m === true),
        () => {},
      );
    look();
    const off = win.onResized(look);
    return () =>
      void off.then(
        (stop) => stop(),
        () => {},
      );
  }, []);
  if (!DRAWS_WINDOW_BAR) return null;
  const run = (act: (win: ReturnType<typeof getCurrentWindow>) => Promise<void>) => () => void act(getCurrentWindow()).catch(() => {});
  return (
    <div role="group" aria-label="Window" className="fixed top-0 right-1 z-[60] flex">
      <ControlButton label="Minimize" onClick={run((w) => w.minimize())}>
        <path d="M1.5 6.5h9" />
      </ControlButton>
      <ControlButton label={maximized ? "Restore" : "Maximize"} onClick={run((w) => w.toggleMaximize())}>
        {maximized ? (
          <path d="M3.8 3.4V2.6c0-.6.5-1.1 1.1-1.1h4.5c.6 0 1.1.5 1.1 1.1v4.5c0 .6-.5 1.1-1.1 1.1h-.8M2.6 3.8h4.5c.6 0 1.1.5 1.1 1.1v4.5c0 .6-.5 1.1-1.1 1.1H2.6c-.6 0-1.1-.5-1.1-1.1V4.9c0-.6.5-1.1 1.1-1.1Z" />
        ) : (
          <rect x={1.5} y={1.5} width={9} height={9} rx={1.6} />
        )}
      </ControlButton>
      <ControlButton label="Close" close onClick={run((w) => w.close())}>
        <path d="m2 2 8 8M10 2l-8 8" />
      </ControlButton>
    </div>
  );
}

/** An empty bar, for a screen without one of its own: opening a project, or after a crash. */
export function PlainWindowBar() {
  return DRAWS_WINDOW_BAR ? <div {...DRAG} className="h-[46px] shrink-0 bg-top" /> : null;
}

/** Over a dialog's backdrop, so the window still moves by its top edge. */
export function DragStrip() {
  return DRAWS_WINDOW_BAR ? <div {...DRAG} className="absolute inset-x-0 top-0 h-[46px]" /> : null;
}
