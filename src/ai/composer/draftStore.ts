// What is typed in the chat box and which agent it is set to start. Kept out
// of the box itself, so the words are still there when the chat moves between
// the side bar and an editor tab, or the side bar closes. The words are also
// on disk, so closing the window doesn't lose them.

import { create } from "zustand";
import type { AgentEntry } from "./agentMenu";

interface ComposerDraft {
  text: string;
  /** The agent Enter starts or the skill it sends the words with, or null for a plain message. */
  agent: AgentEntry | null;
}

const EMPTY: ComposerDraft = { text: "", agent: null };

const DRAFTS_KEY = "texo.chat.drafts";

function loadDrafts(): Record<string, ComposerDraft> {
  try {
    const texts: Record<string, unknown> = JSON.parse(localStorage.getItem(DRAFTS_KEY) ?? "{}");
    return Object.fromEntries(Object.entries(texts).flatMap(([project, text]) => (typeof text === "string" && text ? [[project, { ...EMPTY, text }]] : [])));
  } catch {
    return {};
  }
}

function saveDrafts(drafts: Record<string, ComposerDraft>) {
  try {
    localStorage.setItem(DRAFTS_KEY, JSON.stringify(Object.fromEntries(Object.entries(drafts).flatMap(([project, { text }]) => (text ? [[project, text]] : [])))));
  } catch {
    // No storage: the words still last until the window closes.
  }
}

/** One per project (its path), so words never turn up in another paper's chat. */
export const useComposerDraft = create<{ drafts: Record<string, ComposerDraft> }>(() => ({ drafts: loadDrafts() }));
useComposerDraft.subscribe((s) => saveDrafts(s.drafts));

export function draftOf(drafts: Record<string, ComposerDraft>, project: string): ComposerDraft {
  return drafts[project] ?? EMPTY;
}

/** Changes the draft; the function gets what is there now. */
export function changeDraft(project: string, change: (now: ComposerDraft) => Partial<ComposerDraft>): void {
  useComposerDraft.setState((s) => {
    const now = draftOf(s.drafts, project);
    return { drafts: { ...s.drafts, [project]: { ...now, ...change(now) } } };
  });
}
