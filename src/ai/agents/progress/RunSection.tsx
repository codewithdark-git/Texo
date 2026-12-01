// A titled part of a run: "Now", "Plan", "Steps". Plain heading and content,
// with an optional count at the right.
import type { ReactNode } from "react";

export function RunSection({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className="mb-1 flex items-baseline justify-between gap-2 text-base font-semibold text-strong">
        {title}
        {aside && <span className="text-xs font-normal text-muted tabular-nums">{aside}</span>}
      </h3>
      {children}
    </section>
  );
}
