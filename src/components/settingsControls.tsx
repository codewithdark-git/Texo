// The small building blocks of the settings pages, shared by their sections.
import { isValidElement, type ReactNode } from "react";
import { Codicon } from "./icons";
import { SegmentedControl } from "./ui/SegmentedControl";

/**
 * One labelled setting: its name, a line of help, then the control under them.
 * A lone `Toggle` sits beside the help instead, and the help is part of its
 * click target.
 */
export function Row({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  const name = "text-[13px] font-semibold text-strong";
  if (isValidElement(children) && children.type === Toggle) {
    return (
      <div className="py-2.5">
        {help && <div className={`mb-1 ${name}`}>{label}</div>}
        <label className="flex items-start gap-2 text-[13px]">
          {children}
          <span className={help ? "text-muted" : name}>{help ?? label}</span>
        </label>
      </div>
    );
  }
  return (
    <div className="py-2.5">
      <div className={name}>{label}</div>
      {help && <div className="mt-0.5 text-[13px] text-muted">{help}</div>}
      <div className="mt-1.5 flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/** An on/off setting that applies at once, drawn as a tick box. */
export function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`flex size-[18px] shrink-0 items-center justify-center rounded-sm border ${
        checked ? "border-accent bg-accent text-accent-ink" : "border-border-strong bg-input"
      }`}
    >
      {checked && <Codicon name="check" size={14} />}
    </button>
  );
}

/** One of a few options, all visible. */
export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <SegmentedControl
      label={label}
      value={value}
      onChange={onChange}
      options={options.map(([v, name]) => ({ value: v, label: name }))}
      className="w-fit max-w-full"
    />
  );
}

export function Heading({ children }: { children: ReactNode }) {
  return <h3 className="mb-1 text-sm font-semibold text-strong">{children}</h3>;
}
