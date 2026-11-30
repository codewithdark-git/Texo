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

const kept = new Map<string, unknown>();

/**
 * State that outlives the component, for edits not saved yet: the settings tab
 * unmounts when another tab comes forward. Setting null forgets it. `key` must
 * stay the same while mounted. Never use it for API keys.
 */
export function useKept<T>(key: string): [T | null, (value: T | null) => void] {
  const [value, setValue] = useState<T | null>(() => (kept.get(key) as T | undefined) ?? null);
  const put = useCallback(
    (next: T | null) => {
      if (next === null) kept.delete(key);
      else kept.set(key, next);
      setValue(next);
    },
    [key],
  );
  return [value, put];
}

/** Forgets one kept edit from outside its component. */
export const forgetKept = (key: string) => void kept.delete(key);
