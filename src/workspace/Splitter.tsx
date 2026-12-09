// The line between two parts of the window. It lies over their shared edge, so
// it takes no room: 1 px of border to look at, 5 px to grab. Arrow keys move
// it too, and a double click puts the size back.
import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { holdSliding } from "./Fold";

const STEP = 20;

interface SplitterProps {
  /** What it resizes, for screen readers: "Side bar width". */
  label: string;
  /** "vertical" is a line between left and right. */
  orientation: "vertical" | "horizontal";
  /** The size it sets, in pixels, as it is on screen now. */
  value: number;
  min: number;
  max: number;
  /** The part it sizes lies after the line (right of it, or below), so moving back makes it bigger. */
  after?: boolean;
  /** `done` is false while dragging, then true once on release. */
  onResize: (size: number, done: boolean) => void;
  onReset: () => void;
  /** Where it sits, with its container positioned. */
  style: CSSProperties;
}

/** The size a key asks for, or null for a key that doesn't move the line. */
export function splitterKey(key: string, { orientation, value, min, max, after = false }: Pick<SplitterProps, "orientation" | "value" | "min" | "max" | "after">): number | null {
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const [back, forward] = orientation === "vertical" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
  const sign = after ? -1 : 1;
  if (key === back) return clamp(value - sign * STEP);
  if (key === forward) return clamp(value + sign * STEP);
  if (key === "Home") return min;
  if (key === "End") return max;
  return null;
}

export function Splitter({ label, orientation, value, min, max, after = false, onResize, onReset, style }: SplitterProps) {
  const drag = useRef<{ at: number; from: number; size: number; moved: boolean } | null>(null);
  const vertical = orientation === "vertical";
  const place = (e: PointerEvent) => (vertical ? e.clientX : e.clientY);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { at: place(e), from: value, size: value, moved: false };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const size = Math.min(max, Math.max(min, d.from + (place(e) - d.at) * (after ? -1 : 1)));
    if (size === d.size) return;
    d.size = size;
    d.moved = true;
    holdSliding(true);
    onResize(size, false);
  };
  const onPointerEnd = () => {
    const d = drag.current;
    drag.current = null;
    holdSliding(false);
    if (d?.moved) onResize(d.size, true);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const size = splitterKey(e.key, { orientation, value, min, max, after });
    if (size === null) return;
    e.preventDefault();
    if (size !== value) onResize(size, true);
  };

  return (
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
      style={style}
      className={`absolute z-20 touch-none transition-colors delay-100 duration-[var(--dur-2)] rounded-full hover:bg-accent focus-visible:bg-accent active:bg-accent ${
        vertical ? "inset-y-0 -ml-[2px] w-1 cursor-col-resize" : "inset-x-0 -mt-[2px] h-1 cursor-row-resize"
      }`}
    />
  );
}
