// How the Explorer's two sections are folded and how high the outline is,
// remembered across sessions.

export const EXPLORER_KEY = "texo.explorer";
export const OUTLINE_MIN = 88;
export const OUTLINE_MAX = 800;

export interface ExplorerPrefs {
  filesOpen: boolean;
  outlineOpen: boolean;
  outlineHeight: number;
}

export const DEFAULT_EXPLORER: ExplorerPrefs = { filesOpen: true, outlineOpen: true, outlineHeight: 220 };

export function clampOutline(height: number): number {
  return Number.isFinite(height) ? Math.round(Math.min(OUTLINE_MAX, Math.max(OUTLINE_MIN, height))) : DEFAULT_EXPLORER.outlineHeight;
}

/** The saved prefs; anything missing or odd falls back to the default. */
export function parseExplorer(raw: string | null): ExplorerPrefs {
  let o: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? "null");
    if (parsed && typeof parsed === "object") o = parsed as Record<string, unknown>;
  } catch {
    // Not JSON: start with the defaults.
  }
  const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
  return {
    filesOpen: bool(o.filesOpen, DEFAULT_EXPLORER.filesOpen),
    outlineOpen: bool(o.outlineOpen, DEFAULT_EXPLORER.outlineOpen),
    outlineHeight: typeof o.outlineHeight === "number" ? clampOutline(o.outlineHeight) : DEFAULT_EXPLORER.outlineHeight,
  };
}

export function loadExplorer(): ExplorerPrefs {
  try {
    return parseExplorer(localStorage.getItem(EXPLORER_KEY));
  } catch {
    return DEFAULT_EXPLORER;
  }
}

export function saveExplorer(prefs: ExplorerPrefs) {
  try {
    localStorage.setItem(EXPLORER_KEY, JSON.stringify(prefs));
  } catch {
    // Remembered for this session only.
  }
}
