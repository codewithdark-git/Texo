import { describe, expect, it } from "vitest";
import { formatAllKeys, formatKeys, isWritingTarget, matchesKey, type KeyPress } from "./keys";

/** A key press: `press("ctrl shift", "E", "KeyE")`. */
function press(mods: string, key: string, code?: string, altGraph = false): KeyPress {
  const has = (m: string) => mods.split(" ").includes(m);
  return {
    key,
    code,
    ctrlKey: has("ctrl"),
    shiftKey: has("shift"),
    altKey: has("alt"),
    metaKey: has("meta"),
    getModifierState: (name: string) => name === "AltGraph" && altGraph,
  };
}

describe("matchesKey", () => {
  it("needs exactly the modifiers written", () => {
    expect(matchesKey(press("ctrl shift", "P"), "Ctrl+Shift+P")).toBe(true);
    expect(matchesKey(press("ctrl", "p"), "Ctrl+P")).toBe(true);
    expect(matchesKey(press("ctrl", "P"), "Ctrl+P")).toBe(true); // caps lock
    expect(matchesKey(press("ctrl shift", "P"), "Ctrl+P")).toBe(false);
    expect(matchesKey(press("ctrl", "p"), "Ctrl+Shift+P")).toBe(false);
    expect(matchesKey(press("ctrl alt shift", "P"), "Ctrl+Shift+P")).toBe(false);
    expect(matchesKey(press("ctrl shift meta", "P"), "Ctrl+Shift+P")).toBe(false);
    expect(matchesKey(press("", "p"), "Ctrl+P")).toBe(false);
  });

  it("matches named keys and any of several combinations", () => {
    expect(matchesKey(press("ctrl", "Enter"), "Ctrl+Enter")).toBe(true);
    expect(matchesKey(press("ctrl shift", "Tab"), "Ctrl+Shift+Tab")).toBe(true);
    expect(matchesKey(press("", "F1"), "Ctrl+Shift+P / F1")).toBe(true);
    expect(matchesKey(press("ctrl shift", "P"), "Ctrl+Shift+P / F1")).toBe(true);
    expect(matchesKey(press("", "Escape"), "Esc")).toBe(true);
    expect(matchesKey(press("ctrl", " "), "Ctrl+Space")).toBe(true);
    expect(matchesKey(press("alt", "ArrowLeft"), "Alt+Left")).toBe(true);
  });

  it("matches punctuation, with what Shift makes of it", () => {
    expect(matchesKey(press("ctrl", ","), "Ctrl+,")).toBe(true);
    expect(matchesKey(press("ctrl", "\\"), "Ctrl+\\")).toBe(true);
    expect(matchesKey(press("ctrl shift", "?"), "Ctrl+Shift+/")).toBe(true);
    expect(matchesKey(press("ctrl shift", "|"), "Ctrl+Shift+\\")).toBe(true);
    expect(matchesKey(press("ctrl", "/"), "Ctrl+Shift+/")).toBe(false);
    expect(matchesKey(press("ctrl", "+"), "Ctrl+=")).toBe(true);
    expect(matchesKey(press("ctrl", "+"), "Ctrl++")).toBe(true);
    expect(matchesKey(press("ctrl", "-"), "Ctrl+-")).toBe(true);
  });

  it("goes by the key's place on a layout without Latin letters, and only there", () => {
    expect(matchesKey(press("ctrl shift", "У", "KeyE"), "Ctrl+Shift+E")).toBe(true);
    expect(matchesKey(press("ctrl shift", "У", "KeyE"), "Ctrl+Shift+F")).toBe(false);
    // Dvorak: the key in QWERTY's E place types "."
    expect(matchesKey(press("ctrl", ".", "KeyE"), "Ctrl+E")).toBe(false);
    // German: "-" is where a US keyboard has "/".
    expect(matchesKey(press("ctrl", "-", "Slash"), "Ctrl+/")).toBe(false);
    expect(matchesKey(press("ctrl", "Enter", "KeyE"), "Ctrl+E")).toBe(false);
  });

  it("leaves characters typed with right Alt alone", () => {
    expect(matchesKey(press("ctrl alt", "b", "KeyB"), "Ctrl+Alt+B")).toBe(true);
    expect(matchesKey(press("ctrl alt", "b", "KeyB", true), "Ctrl+Alt+B")).toBe(false);
  });

  it("refuses a combination it can't read", () => {
    expect(() => matchesKey(press("ctrl", "p"), "Cmd+P")).toThrow(/Cmd/);
    expect(() => formatKeys("Ctrl+")).not.toThrow(); // the "+" key
    expect(() => formatKeys(" ")).toThrow(/No key/);
  });
});

describe("formatKeys", () => {
  it("shows the main combination in one spelling", () => {
    expect(formatKeys("shift+ctrl+p")).toBe("Ctrl+Shift+P");
    expect(formatKeys("Ctrl+Shift+P / F1")).toBe("Ctrl+Shift+P");
    expect(formatKeys("alt+ctrl+b")).toBe("Ctrl+Alt+B");
    expect(formatKeys("Ctrl+\\")).toBe("Ctrl+\\");
    expect(formatKeys("ctrl+enter")).toBe("Ctrl+Enter");
    expect(formatKeys("escape")).toBe("Esc");
    expect(formatKeys(undefined)).toBe("");
    expect(formatAllKeys("ctrl+shift+p / f1")).toBe("Ctrl+Shift+P / F1");
  });
});

describe("isWritingTarget", () => {
  /** An element whose nearest ancestors match some of the selector's parts. */
  const inside = (part: string) => ({ closest: (sel: string) => (sel.includes(part) ? {} : null) }) as unknown as EventTarget;

  it("is true in text fields and both editors", () => {
    expect(isWritingTarget(inside("textarea"))).toBe(true);
    expect(isWritingTarget(inside('[type="search"]'))).toBe(true);
    expect(isWritingTarget(inside('[role="textbox"]'))).toBe(true);
    expect(isWritingTarget({ isContentEditable: true, closest: () => null } as unknown as EventTarget)).toBe(true);
  });

  it("is false for buttons, checkboxes, the window and nothing", () => {
    expect(isWritingTarget(inside('[type="checkbox"]'))).toBe(false);
    expect(isWritingTarget(inside("button"))).toBe(false);
    expect(isWritingTarget({} as EventTarget)).toBe(false);
    expect(isWritingTarget(null)).toBe(false);
  });
});
