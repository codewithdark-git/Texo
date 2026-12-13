// What Texo looks like: one of the looks in looks.ts, in light or dark (or as
// the system says). The choice is stored per machine and applied to the page
// (variables and `data-theme` on <html>), the editor, and the window's frame.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { coloursOf, DEFAULT_LOOK, isLook, SHAPES, type Look, type Theme } from "./looks";

export type ThemePref = "system" | "light" | "dark";
export type { Look, Theme };

const KEY = "texo.theme";
const LOOK_KEY = "texo.look";
const media = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<(theme: Theme, look: Look) => void>();

export function getThemePref(): ThemePref {
  try {
    const value = localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}

export function getLook(): Look {
  try {
    const value = localStorage.getItem(LOOK_KEY);
    return isLook(value) ? value : DEFAULT_LOOK;
  } catch {
    return DEFAULT_LOOK;
  }
}

export function resolvedTheme(pref: ThemePref = getThemePref()): Theme {
  if (pref === "system") return media.matches ? "dark" : "light";
  return pref;
}

export function applyTheme() {
  const pref = getThemePref();
  const theme = resolvedTheme(pref);
  const look = getLook();
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.look = look;
  root.style.colorScheme = theme;
  for (const [name, value] of Object.entries({ ...coloursOf(look, theme), ...SHAPES[look] })) root.style.setProperty(`--${name}`, value);
  listeners.forEach((fn) => fn(theme, look));
  // Match the window's own frame too; null hands it back to the system setting.
  void getCurrentWindow()
    .setTheme(pref === "system" ? null : theme)
    .catch(() => {});
}

export function setThemePref(pref: ThemePref) {
  try {
    if (pref === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    // Applies for this session only.
  }
  applyTheme();
}

export function setLook(look: Look) {
  try {
    localStorage.setItem(LOOK_KEY, look);
  } catch {
    // Applies for this session only.
  }
  applyTheme();
}

export function onThemeChange(fn: (theme: Theme, look: Look) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

media.addEventListener("change", () => {
  if (getThemePref() === "system") applyTheme();
});
