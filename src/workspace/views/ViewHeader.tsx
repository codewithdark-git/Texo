// The parts every side bar view is built from: the title row, the
// section headers that fold, icon buttons, and the class of a list row.
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { Glyph, type GlyphName } from "../../components/icons";

/** A list or tree row. Its corners are round, so a list keeps 6 px free at its sides (`listClass`). */
export const rowClass = "flex h-7 w-full items-center rounded-md text-left text-sm text-text hover:bg-surface-2";
export const listClass = "px-1.5";
/** The row that is open or chosen. */
export const selectedRowClass = "flex h-7 w-full items-center rounded-md text-left text-sm bg-selected text-selected-ink";
/** A line of text where a list would be. */
export const noteClass = "px-4 py-1.5 text-sm text-muted";

interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Read out, and shown on hover. */
  label: string;
  icon: GlyphName | ReactNode;
  /** For a button that switches something on and off. */
  pressed?: boolean;
  size?: number;
  ref?: Ref<HTMLButtonElement>;
}

export function IconButton({ label, icon, pressed, size = 16, className = "", ...rest }: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className={`grid size-[26px] shrink-0 place-items-center rounded-sm disabled:opacity-40 ${
        pressed ? "bg-selected text-selected-ink" : "text-muted enabled:hover:bg-surface-2 enabled:hover:text-text"
      } ${className}`}
      {...rest}
    >
      {typeof icon === "string" ? <Glyph name={icon as GlyphName} size={size} /> : icon}
    </button>
  );
}

/** A view's name, with its buttons at the right. */
export function ViewHeader({ title, actions, id }: { title: string; actions?: ReactNode; id?: string }) {
  return (
    <div className="flex h-11 shrink-0 items-center gap-0.5 pr-2 pl-4">
      <h2 id={id} className="min-w-0 flex-1 truncate text-base font-semibold text-strong">
        {title}
      </h2>
      {actions}
    </div>
  );
}

interface SectionHeaderProps {
  title: string;
  /** Shown at the right, before the actions. */
  count?: ReactNode;
  open: boolean;
  /** Left out, the section can't be folded. */
  onToggle?: () => void;
  actions?: ReactNode;
  /** The id of what it folds. */
  controls?: string;
  className?: string;
}

export function SectionHeader({ title, count, open, onToggle, actions, controls, className = "" }: SectionHeaderProps) {
  const name = (
    <>
      {onToggle && <Glyph name="chevron-right" size={12} className={`transition-transform duration-[var(--dur-2)] ${open ? "rotate-90" : ""}`} />}
      <span className="truncate">{title}</span>
    </>
  );
  return (
    <div className={`flex h-7 shrink-0 items-center gap-0.5 pr-2 text-sm font-semibold text-strong ${className}`}>
      <h3 className="h-full min-w-0 flex-1">
        {onToggle ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? controls : undefined}
            onClick={onToggle}
            className="flex h-full w-full min-w-0 items-center gap-1.5 pl-2 text-left font-semibold"
          >
            {name}
          </button>
        ) : (
          <span className="flex h-full min-w-0 items-center pl-4">{name}</span>
        )}
      </h3>
      {count !== undefined && <span className="shrink-0 px-1 font-normal text-muted tabular-nums">{count}</span>}
      {actions}
    </div>
  );
}
