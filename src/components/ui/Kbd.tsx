// A keyboard shortcut, drawn as a small key cap: <Kbd>Ctrl+P</Kbd>.
import type { ReactNode } from "react";

export function Kbd({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={`inline-flex items-center rounded-[3px] border border-border-strong px-1 py-0.5 font-sans text-[11px] leading-none whitespace-nowrap text-muted ${className}`}
    >
      {children}
    </kbd>
  );
}
