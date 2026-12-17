// What the "Write a paper" page remembers for the open project: the material
// as it is being put together, which paper it shows, and the edits of the
// facts sheet and the outline until they are sent. Kept in localStorage, so
// closing the tab or the app loses nothing.

import { create } from "zustand";
import { readMaterial, EMPTY_MATERIAL } from "./paperLogic";
import type { FactEdit, Material, Outline } from "./paperTypes";

export interface FactsDraft {
  edits: Record<string, FactEdit>;
  added: FactEdit[];
  note: string;
}

export interface OutlineDraft {
  outline: Outline;
  note: string;
  target: string;
}

interface Saved {
  material: Material;
  /** The paper shown: a run's id, "new" for the material form, null for the latest. */
  shown: string | null;
  facts: Record<string, FactsDraft>;
  outlines: Record<string, OutlineDraft>;
}

export const EMPTY_FACTS: FactsDraft = { edits: {}, added: [], note: "" };
const EMPTY: Saved = { material: EMPTY_MATERIAL, shown: null, facts: {}, outlines: {} };
export const paperKey = (project: string) => `texo.paper.${project}`;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function readSaved(raw: string | null): Saved {
  try {
    const o = JSON.parse(raw ?? "null") as unknown;
    if (!isObj(o)) return EMPTY;
    return {
      material: readMaterial(o.material),
      shown: typeof o.shown === "string" ? o.shown : null,
      facts: isObj(o.facts) ? (o.facts as Saved["facts"]) : {},
      outlines: isObj(o.outlines) ? (o.outlines as Saved["outlines"]) : {},
    };
  } catch {
    return EMPTY;
  }
}

interface PaperStore extends Saved {
  project: string | null;
  load: (project: string) => void;
  setMaterial: (patch: Partial<Material>) => void;
  show: (shown: string | null) => void;
  setFacts: (runId: string, patch: Partial<FactsDraft>) => void;
  setOutline: (runId: string, draft: OutlineDraft | null) => void;
  /** The answer was sent: its edits are part of the run now. */
  sent: (runId: string) => void;
  /** A stopped paper goes on as another run: its unsent edits go along. */
  carry: (from: string, to: string) => void;
}

const without = <T>(r: Record<string, T>, id: string) => {
  const out = { ...r };
  delete out[id];
  return out;
};

let timer: ReturnType<typeof setTimeout> | undefined;

export const usePaper = create<PaperStore>((set, get) => {
  const write = () => {
    clearTimeout(timer);
    timer = undefined;
    const { project, material, shown, facts, outlines } = get();
    if (!project) return;
    try {
      localStorage.setItem(paperKey(project), JSON.stringify({ material, shown, facts, outlines }));
    } catch {
      // Remembered for this session only.
    }
  };
  /** Typing doesn't write on every key. */
  const change = (patch: Partial<Saved>, now = false) => {
    set(patch);
    if (now) write();
    else {
      clearTimeout(timer);
      timer = setTimeout(write, 400);
    }
  };
  return {
    ...EMPTY,
    project: null,
    load: (project) => {
      if (get().project === project) return;
      if (timer) write();
      let raw: string | null = null;
      try {
        raw = localStorage.getItem(paperKey(project));
      } catch {
        // No storage: start empty.
      }
      set({ project, ...readSaved(raw) });
    },
    setMaterial: (patch) => change({ material: { ...get().material, ...patch } }),
    show: (shown) => change({ shown }, true),
    setFacts: (runId, patch) => change({ facts: { ...get().facts, [runId]: { ...EMPTY_FACTS, ...get().facts[runId], ...patch } } }),
    setOutline: (runId, draft) => change({ outlines: draft ? { ...get().outlines, [runId]: draft } : without(get().outlines, runId) }),
    sent: (runId) => change({ facts: without(get().facts, runId), outlines: without(get().outlines, runId) }, true),
    carry: (from, to) => {
      const { facts, outlines } = get();
      change(
        {
          shown: to,
          facts: facts[from] ? { ...without(facts, from), [to]: facts[from] } : facts,
          outlines: outlines[from] ? { ...without(outlines, from), [to]: outlines[from] } : outlines,
        },
        true,
      );
    },
  };
});
