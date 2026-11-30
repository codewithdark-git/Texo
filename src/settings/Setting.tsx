// How one setting looks on the Settings page: its name, a line of help, then
// the control, with a line between settings. While something is typed in the
// search box, the settings that don't match draw nothing.
import { createContext, useContext, useEffect, useId, useState, type ReactNode } from "react";
import { Toggle } from "../components/settingsControls";
import { Input, inputClass } from "../components/ui/Input";
import { SETTINGS, type SettingId } from "./settingsLogic";

/** The settings the search found; null when nothing is searched. */
export const FoundSettings = createContext<Set<SettingId> | null>(null);

/** Whether a setting is on the page now. */
export function useShown(...ids: SettingId[]): boolean {
  const found = useContext(FoundSettings);
  return !found || ids.some((id) => found.has(id));
}

/** Whether the page shows search results now. */
export const useSearching = () => useContext(FoundSettings) !== null;

/** A field as wide as fits, up to 300 px. */
export const fieldClass = `${inputClass} max-w-[300px]`;

interface SettingProps {
  id: SettingId;
  /** In place of the listed name, such as one with the provider in it. */
  title?: string;
  help?: ReactNode;
  /** Beside the name, on the right. */
  action?: ReactNode;
  /** The field the name belongs to. */
  htmlFor?: string;
  children?: ReactNode;
}

export function Setting({ id, title = SETTINGS[id].title, help = SETTINGS[id].help, action, htmlFor, children }: SettingProps) {
  if (!useShown(id)) return null;
  const name = "font-semibold text-strong";
  return (
    <div data-setting={id} className="max-w-[640px] border-b border-border pt-3 pb-3.5 text-[13px] last:border-b-0">
      <div className="flex min-h-[18px] items-center justify-between gap-3">
        {htmlFor ? (
          <label htmlFor={htmlFor} className={name}>
            {title}
          </label>
        ) : (
          <div className={name}>{title}</div>
        )}
        {action}
      </div>
      {help && <div className="mt-0.5 leading-[1.4] text-muted">{help}</div>}
      {children && <div className="mt-[7px]">{children}</div>}
    </div>
  );
}

/** An on/off setting: a tick box with its help beside it, all of it a click target. */
export function ToggleSetting({ id, checked, onChange, children }: { id: SettingId; checked: boolean; onChange: (on: boolean) => void; children?: ReactNode }) {
  const { title, help } = SETTINGS[id];
  return (
    <Setting id={id} help={null}>
      <label className="flex items-start gap-2 leading-[1.4]">
        <Toggle label={title} checked={checked} onChange={onChange} />
        <span>{help}</span>
      </label>
      {children}
    </Setting>
  );
}

/** One of a few values, as a drop-down. */
export function SelectSetting<T extends string>({
  id,
  value,
  options,
  onChange,
  disabled,
  children,
}: {
  id: SettingId;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const field = useId();
  return (
    <Setting id={id} htmlFor={field}>
      <select id={field} className={fieldClass} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)}>
        {options.map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </select>
      {children}
    </Setting>
  );
}

/** What a typed number means: the number when it can be used as it stands, else null. */
export function usableNumber(text: string, min: number, max: number): number | null {
  const n = Number(text);
  return text.trim() !== "" && Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/** A whole number. It applies while typing once it is in range; leaving the field puts an unusable one right. */
export function NumberSetting({
  id,
  value,
  min,
  max,
  onChange,
  children,
}: {
  id: SettingId;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  children?: ReactNode;
}) {
  const field = useId();
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const leave = () => {
    const n = Math.round(Number(text));
    const next = text.trim() === "" || Number.isNaN(n) ? value : Math.min(max, Math.max(min, n));
    setText(String(next));
    if (next !== value) onChange(next);
  };
  return (
    <Setting id={id} htmlFor={field}>
      <Input
        id={field}
        type="number"
        min={min}
        max={max}
        value={text}
        className="max-w-[300px]"
        onChange={(e) => {
          setText(e.target.value);
          const n = usableNumber(e.target.value, min, max);
          if (n !== null && n !== value) onChange(n);
        }}
        onBlur={leave}
        onKeyDown={(e) => e.key === "Enter" && leave()}
      />
      {children}
    </Setting>
  );
}

/** A small table of names and values, such as the programs found. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[minmax(90px,auto)_minmax(0,1fr)] border-t border-border">
      {rows.map(([name, value]) => (
        <div key={name} className="col-span-2 grid grid-cols-subgrid gap-x-4 border-b border-border py-[3px] last:border-b-0">
          <dt className="text-muted">{name}</dt>
          <dd className="min-w-0">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
