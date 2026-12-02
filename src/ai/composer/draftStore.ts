// What is typed in the chat box and which agent it is set to start. Kept out
// of the box itself, so the words are still there when the chat moves between
// the side bar and an editor tab, or the side bar closes.

import { create } from "zustand";
import type { AgentEntry } from "./agentMenu";

interface ComposerDraft {
  text: string;
  /** The agent Enter starts, or null to send to the chat. */
  agent: AgentEntry | null;
}

const EMPTY: ComposerDraft = { text: "", agent: null };

/** One per project (its path), so words never turn up in another paper's chat. */
export const useComposerDraft = create<{ drafts: Record<string, ComposerDraft> }>(() => ({ drafts: {} }));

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
