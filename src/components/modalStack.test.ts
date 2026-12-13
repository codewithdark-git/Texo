// Which open dialog an Esc is for, and where focus goes when one closes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { dropDialog, pushDialog, returnFocus, takesEscape, type OpenDialog } from "./modalStack";

/** A stand-in for an element: what is inside it, and whether it is on the page. */
const el = (inside: unknown[] = [], isConnected = true) => ({ contains: (n: unknown) => inside.includes(n), isConnected, focus: vi.fn() }) as unknown as HTMLElement;
const esc = { key: "Escape", defaultPrevented: false };
const opened: OpenDialog[] = [];
const open = (panel: HTMLElement, opener: HTMLElement | null) => {
  const d = { panel, opener };
  pushDialog(d);
  opened.push(d);
  return d;
};
afterEach(() => opened.splice(0).forEach(dropDialog));

describe("open dialogs", () => {
  it("closes only the one on top with Esc, and not for a press something else took", () => {
    const below = open(el(), null);
    const above = open(el(), null);
    expect([takesEscape(esc, below), takesEscape(esc, above)]).toEqual([false, true]);
    expect(takesEscape({ ...esc, defaultPrevented: true }, above)).toBe(false);
    expect(takesEscape({ ...esc, key: "a" }, above)).toBe(false);
    dropDialog(above);
    expect(takesEscape(esc, below)).toBe(true);
  });

  it("gives focus back to what opened it, if that is still there", () => {
    const button = el();
    const d = open(el(), button);
    dropDialog(d);
    returnFocus(d);
    expect(button.focus).toHaveBeenCalledTimes(1);
    const gone = el([], false);
    returnFocus({ panel: el(), opener: gone });
    expect(gone.focus).not.toHaveBeenCalled();
  });

  it("leaves focus to the dialog that took its place, which then gives it back", () => {
    const editor = el();
    const line = el();
    // "Saving your files…" had focus on its line when the question came up.
    const busy = open(el([line]), editor);
    const question = open(el(), line);
    dropDialog(busy);
    returnFocus(busy);
    expect(editor.focus).not.toHaveBeenCalled();
    dropDialog(question);
    returnFocus(question);
    expect(line.focus).not.toHaveBeenCalled();
    expect(editor.focus).toHaveBeenCalledTimes(1);
  });
});
