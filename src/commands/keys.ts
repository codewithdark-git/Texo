// Key combinations written as text, such as "Ctrl+Shift+P". Two or more for
// one action are written with " / " between them: "Ctrl+Shift+P / F1".

export type KeyPress = Pick<KeyboardEvent, "key" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey"> &
  Partial<Pick<KeyboardEvent, "code" | "getModifierState">>;

interface Chord {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  /** As in `KeyboardEvent.key`, lower case. */
  key: string;
}

const NAMES: Record<string, string> = {
  esc: "escape",
  space: " ",
  del: "delete",
  up: "arrowup",
  down: "arrowdown",
  left: "arrowleft",
  right: "arrowright",
};

const SHOWN: Record<string, string> = {
  " ": "Space",
  escape: "Esc",
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  pageup: "PageUp",
  pagedown: "PageDown",
};

/** What Shift turns a key into on a US keyboard, so "Ctrl+Shift+/" also matches the "?" it types. */
const SHIFTED: Record<string, string> = {
  "/": "?", ",": "<", ".": ">", ";": ":", "'": '"', "[": "{", "]": "}", "\\": "|", "`": "~", "-": "_", "=": "+",
  "1": "!", "2": "@", "3": "#", "4": "$", "5": "%", "6": "^", "7": "&", "8": "*", "9": "(", "0": ")",
};

/** Keys that type something else on other layouts, by where they are on the keyboard. */
const CODES: Record<string, string> = {
  "/": "Slash", ",": "Comma", ".": "Period", ";": "Semicolon", "'": "Quote", "[": "BracketLeft", "]": "BracketRight",
  "\\": "Backslash", "`": "Backquote", "-": "Minus", "=": "Equal",
};

function codeOf(key: string): string | undefined {
  if (/^[a-z]$/.test(key)) return `Key${key.toUpperCase()}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  return CODES[key];
}

function parseChord(text: string): Chord {
  const chord: Chord = { ctrl: false, alt: false, shift: false, key: "" };
  // A "+" at the end is the key itself: "Ctrl++".
  const parts = text.trim().split(/\+(?!$)/);
  const key = parts.pop()!.toLowerCase();
  for (const part of parts) {
    const mod = part.trim().toLowerCase();
    if (mod !== "ctrl" && mod !== "alt" && mod !== "shift") throw new Error(`Unknown key "${part}" in "${text}"`);
    chord[mod] = true;
  }
  if (!key) throw new Error(`No key in "${text}"`);
  chord.key = NAMES[key] ?? key;
  return chord;
}

const parsed = new Map<string, Chord[]>();

function chordsOf(keys: string): Chord[] {
  let chords = parsed.get(keys);
  if (!chords) parsed.set(keys, (chords = keys.split(" / ").map(parseChord)));
  return chords;
}

/** Whether a key press is one of `keys`. The modifiers must be exactly those written. */
export function matchesKey(e: KeyPress, keys: string): boolean {
  // Right Alt types characters on many layouts, and Windows reports it as Ctrl+Alt.
  if (e.metaKey || e.getModifierState?.("AltGraph")) return false;
  const pressed = e.key.toLowerCase();
  return chordsOf(keys).some((c) => {
    if (c.ctrl !== e.ctrlKey || c.alt !== e.altKey || c.shift !== e.shiftKey) return false;
    if (pressed === c.key || (c.shift && pressed === SHIFTED[c.key])) return true;
    if (c.key === "=" && pressed === "+") return true; // the number pad's, and where "+" needs no Shift
    // A Greek or Cyrillic layout, say: go by the key's place, since it can't type the letter at all.
    const latin = /^[\x20-\x7e]$/.test(pressed);
    const named = pressed.length > 1 && pressed !== "dead" && pressed !== "unidentified";
    return !latin && !named && e.code !== undefined && e.code === codeOf(c.key);
  });
}

function show(c: Chord): string {
  const key = SHOWN[c.key] ?? (c.key.length === 1 ? c.key.toUpperCase() : c.key[0].toUpperCase() + c.key.slice(1));
  return [c.ctrl && "Ctrl", c.shift && "Shift", c.alt && "Alt", key].filter(Boolean).join("+");
}

/** The main combination, as menus and tooltips show it: "Ctrl+Shift+P". Empty when there is none. */
export function formatKeys(keys: string | undefined): string {
  return keys ? show(chordsOf(keys)[0]) : "";
}

/** Every combination, as the shortcuts list shows them: "Ctrl+Shift+P / F1". */
export function formatAllKeys(keys: string): string {
  return chordsOf(keys).map(show).join(" / ");
}

interface ElementLike {
  closest?: (selector: string) => unknown;
  isContentEditable?: boolean;
}

const TEXT_FIELDS =
  'textarea, input:not([type]), input:is([type="text"], [type="search"], [type="url"], [type="email"], [type="tel"], [type="password"], [type="number"], [type="date"], [type="time"]), [role="textbox"]';

/** Whether typing goes into this element: a text field, the code editor or the Visual editor. */
export function isWritingTarget(el: EventTarget | null | undefined): boolean {
  const e = el as ElementLike | null | undefined;
  if (!e) return false;
  return e.isContentEditable === true || !!e.closest?.(TEXT_FIELDS);
}
