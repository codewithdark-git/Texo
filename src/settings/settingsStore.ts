// Where the Settings page is: its scope, the section of each scope and the
// search text. Kept outside the page because its tab unmounts while another
// tab is in front. ui.ts sets it, so this must not import the app's stores.

import { useCallback, useState } from "react";
import { create } from "zustand";
import { resolveSection, scopeOf, type AllSection, type ProjectSection, type SectionId, type SettingsScope } from "./settingsLogic";

interface SettingsPlace {
  scope: SettingsScope;
  section: { all: AllSection; project: ProjectSection };
  query: string;
  /** Where the page should put focus once it shows; it clears this. */
  focus: "search" | "content" | null;
  setScope: (scope: SettingsScope) => void;
  /** Shows a section, in its scope, and ends the search. */
  go: (section: SectionId) => void;
  setQuery: (query: string) => void;
  /** Settings were asked for, maybe by section name; with none, it stays where it was. */
  ask: (name?: string) => void;
  focused: () => void;
}

export const useSettingsPlace = create<SettingsPlace>((set, get) => ({
  scope: "all",
  section: { all: "editor", project: "project.general" },
  query: "",
  focus: null,
  setScope: (scope) => set({ scope }),
  go: (section) => {
    const scope = scopeOf(section);
    set((s) => ({ scope, section: { ...s.section, [scope]: section }, query: "" }));
  },
  setQuery: (query) => set({ query }),
  ask: (name) => {
    const section = name === undefined ? null : resolveSection(name);
    if (section) get().go(section);
    set({ focus: section ? "content" : "search" });
  },
  focused: () => set({ focus: null }),
}));

let showTab: () => boolean = () => false;
/** Shows the settings tab, or says false when no project is open to show it in. */
export const showSettingsTab = () => showTab();
/** The editor's tabs, which load with the workspace, say how to show Settings among them. */
export function onShowSettingsTab(show: () => boolean) {
  showTab = show;
}

const KEPT_PREFIX = "texo.unsaved.";
const kept = new Map<string, unknown>();

function readKept<T>(key: string): T | null {
  if (!kept.has(key)) {
    try {
      kept.set(key, JSON.parse(localStorage.getItem(KEPT_PREFIX + key) ?? "null"));
    } catch {
      return null;
    }
  }
  return (kept.get(key) as T | null) ?? null;
}

export function writeKept<T>(key: string, value: T | null) {
  kept.set(key, value);
  try {
    if (value === null) localStorage.removeItem(KEPT_PREFIX + key);
    else localStorage.setItem(KEPT_PREFIX + key, JSON.stringify(value));
  } catch {
    // No storage: it still lasts until the window closes.
  }
}

/**
 * State that outlives the component, for edits not saved yet: the settings tab
 * unmounts when another tab comes forward. It is also on disk, so closing the
 * window doesn't lose it. Setting null forgets it. `key` must stay the same
 * while mounted. Never use it for API keys.
 */
export function useKept<T>(key: string): [T | null, (value: T | null) => void] {
  const [value, setValue] = useState<T | null>(() => readKept<T>(key));
  const put = useCallback(
    (next: T | null) => {
      writeKept(key, next);
      setValue(next);
    },
    [key],
  );
  return [value, put];
}

/** Forgets one kept edit from outside its component. */
export const forgetKept = (key: string) => writeKept(key, null);
