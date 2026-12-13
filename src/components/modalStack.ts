// The dialogs that are open, the last one on top. Only that one reacts to Esc,
// and focus goes back to whatever opened a dialog, also when that was inside
// another dialog that has closed in the meantime.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

export interface OpenDialog {
  panel: HTMLElement;
  /** What had focus when it opened. */
  opener: HTMLElement | null;
}

const open: OpenDialog[] = [];

export function pushDialog(dialog: OpenDialog) {
  open.push(dialog);
}

export function dropDialog(dialog: OpenDialog) {
  const at = open.indexOf(dialog);
  if (at >= 0) open.splice(at, 1);
}

/** Whether an Esc is for this dialog. One press closes one thing, so a press somebody took is for nobody else. */
export function takesEscape(e: Pick<KeyboardEvent, "key" | "defaultPrevented">, dialog: OpenDialog): boolean {
  return e.key === "Escape" && !e.defaultPrevented && open[open.length - 1] === dialog;
}

/** Gives focus back after `dialog` closed, or leaves that to a dialog that was opened from it. */
export function returnFocus(dialog: OpenDialog) {
  const heir = open.find((d) => d.opener && dialog.panel.contains(d.opener));
  if (heir) heir.opener = dialog.opener;
  else if (dialog.opener?.isConnected) dialog.opener.focus();
}

/** Makes `panel` a dialog of the stack for as long as it is mounted. */
export function useOpenDialog(panel: RefObject<HTMLElement | null>, onClose: () => void) {
  // Read during the first render, before autoFocus moves focus into the dialog.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const dialog = useRef<OpenDialog | null>(null);

  // On the stack before the dialog it replaces, if any, hands its focus back.
  useLayoutEffect(() => {
    const mine: OpenDialog = { panel: panel.current!, opener };
    dialog.current = mine;
    pushDialog(mine);
    return () => dropDialog(mine);
  }, [panel, opener]);

  useEffect(() => {
    const mine = dialog.current!;
    return () => returnFocus(mine);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!dialog.current || !takesEscape(e, dialog.current)) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}
