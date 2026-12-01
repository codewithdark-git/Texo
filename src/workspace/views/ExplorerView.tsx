// The Explorer: the project's files, with the outline of the file in front
// underneath. Both fold, and the line between them can be dragged (or moved
// with the arrow keys).
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { FileTree } from "../FileTree";
import { Outline } from "../Outline";
import { clampOutline, loadExplorer, OUTLINE_MAX, OUTLINE_MIN, saveExplorer, type ExplorerPrefs } from "./explorerPrefs";
import { ViewHeader } from "./ViewHeader";

interface ExplorerViewProps {
  /** The open project's folder. */
  project: string;
  /** The folder files are dragged over from outside ("" for the project itself), or null. */
  dropTarget: string | null;
}

export function ExplorerView({ project, dropTarget }: ExplorerViewProps) {
  const [prefs, setPrefs] = useState(loadExplorer);
  const drag = useRef<{ y: number; height: number } | null>(null);
  const outline = useRef<HTMLDivElement>(null);

  const update = (patch: Partial<ExplorerPrefs>, persist = true) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    if (persist) saveExplorer(next);
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    // What is on screen: a short window may already show less than the saved height.
    drag.current = { y: e.clientY, height: outline.current?.offsetHeight ?? prefs.outlineHeight };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (drag.current) update({ outlineHeight: clampOutline(drag.current.height + drag.current.y - e.clientY) }, false);
  };
  const onPointerEnd = () => {
    if (!drag.current) return;
    drag.current = null;
    saveExplorer(prefs);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowUp" ? 22 : e.key === "ArrowDown" ? -22 : 0;
    if (!step) return;
    e.preventDefault();
    update({ outlineHeight: clampOutline(prefs.outlineHeight + step) });
  };

  const both = prefs.filesOpen && prefs.outlineOpen;
  return (
    <section aria-label="Explorer" className="flex h-full min-h-0 flex-col">
      <ViewHeader title="Explorer" />
      <FileTree key={project} dropTarget={dropTarget} open={prefs.filesOpen} onToggle={() => update({ filesOpen: !prefs.filesOpen })} />
      <div
        ref={outline}
        style={both ? { height: prefs.outlineHeight, maxHeight: "70%" } : undefined}
        className={`relative flex min-h-0 flex-col border-t border-border ${prefs.outlineOpen && !both ? "flex-1" : "shrink-0"}`}
      >
        {both && (
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Outline height"
            aria-valuenow={prefs.outlineHeight}
            aria-valuemin={OUTLINE_MIN}
            aria-valuemax={OUTLINE_MAX}
            tabIndex={0}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onKeyDown={onKeyDown}
            className="absolute inset-x-0 -top-0.5 z-10 h-1 cursor-row-resize touch-none transition-colors duration-[var(--dur-2)] hover:bg-accent focus-visible:bg-accent active:bg-accent"
          />
        )}
        <Outline open={prefs.outlineOpen} onToggle={() => update({ outlineOpen: !prefs.outlineOpen })} />
      </div>
    </section>
  );
}
