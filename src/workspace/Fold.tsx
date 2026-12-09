// A part of the window that opens and closes smoothly: the side bar, the
// bottom panel and the chat. Its content keeps its size while the part slides
// over it, so nothing inside is squeezed or laid out again on the way.
import { useRef, type ReactNode } from "react";

interface FoldProps {
  axis: "width" | "height";
  /** Its size in pixels; 0 closes it. */
  size: number;
  className?: string;
  children: ReactNode;
}

export function Fold({ axis, size, className = "", children }: FoldProps) {
  const last = useRef(size);
  if (size > 0) last.current = size;
  return (
    // Closed, it is out of reach of the keyboard and of screen readers too.
    <div inert={size === 0} data-closed={size === 0 || undefined} style={{ [axis]: size }} className={`texo-part texo-fold relative shrink-0 overflow-hidden ${className}`}>
      <div style={{ [axis]: last.current }} className={axis === "width" ? "h-full" : "w-full"}>
        {children}
      </div>
    </div>
  );
}

let settle: ReturnType<typeof setTimeout> | undefined;

/** While sizes follow the pointer or the window, the parts must not lag behind: `[data-resizing]` stops the sliding. */
export function holdSliding(on: boolean) {
  if (typeof document === "undefined") return;
  clearTimeout(settle);
  if (on) document.documentElement.dataset.resizing = "";
  else settle = setTimeout(() => delete document.documentElement.dataset.resizing, 120);
}
