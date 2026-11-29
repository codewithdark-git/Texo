import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Input } from "./ui/Input";

interface ModalProps {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  /** Wider still, for galleries. */
  extraWide?: boolean;
}

export function Modal({ title, children, onClose, wide, extraWide }: ModalProps) {
  const panel = useRef<HTMLDivElement>(null);
  // Read during the first render, before autoFocus moves focus into the dialog.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Give focus back to whatever opened the dialog once it closes.
  useEffect(
    () => () => {
      if (opener?.isConnected) opener.focus();
    },
    [opener],
  );

  // Keep Tab inside the dialog instead of reaching the page behind it.
  const trapTab = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Tab" || !panel.current) return;
    const focusable = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) => !el.hasAttribute("disabled") && el.tabIndex >= 0 && el.offsetParent !== null,
    );
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !panel.current.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (active === last || !panel.current.contains(active))) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={trapTab}
        className={`texo-pop max-h-[calc(100vh-2rem)] w-full overflow-y-auto rounded-[6px] border border-border-strong bg-surface p-4 shadow-[var(--shadow-pop)] ${extraWide ? "max-w-5xl" : wide ? "max-w-2xl" : "max-w-md"}`}
      >
        <h2 className="mb-3 text-base font-semibold text-strong">{title}</h2>
        {children}
      </div>
    </div>
  );
}

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

export function Button({
  variant = "secondary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "danger" | "ghost";
}) {
  const styles = {
    primary: "bg-accent text-accent-ink hover:bg-accent-strong",
    secondary: "border border-border-strong text-text hover:bg-surface-2",
    // Outlined until the pointer is on it, so a red block never shouts from a dialog.
    danger: "border border-danger text-danger hover:bg-danger hover:text-bg",
    ghost: "text-muted hover:text-text hover:bg-surface-2",
  }[variant];
  return (
    <button
      type="button"
      className={`inline-flex h-[26px] items-center gap-1.5 rounded-sm px-3 text-[13px] whitespace-nowrap disabled:opacity-50 ${styles} ${className}`}
      {...props}
    />
  );
}

interface PromptProps {
  title: string;
  label: string;
  initial?: string;
  confirmLabel: string;
  onSubmit: (value: string) => void;
  onClose: () => void;
  children?: ReactNode;
}

/** A small form dialog with one text field. */
export function PromptDialog({
  title,
  label,
  initial = "",
  confirmLabel,
  onSubmit,
  onClose,
  children,
}: PromptProps) {
  const [value, setValue] = useState(initial);
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.select(), []);

  return (
    <Modal title={title} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) onSubmit(value.trim());
        }}
      >
        <label htmlFor={id} className="mb-1 block text-[13px]">{label}</label>
        <Input
          id={id}
          ref={input}
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        {children}
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!value.trim()}>
            {confirmLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

interface ConfirmProps {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  danger,
  onConfirm,
  onClose,
}: ConfirmProps) {
  return (
    <Modal title={title} onClose={onClose}>
      <div className="text-[13px] leading-[1.45]">{message}</div>
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button autoFocus variant={danger ? "danger" : "primary"} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
