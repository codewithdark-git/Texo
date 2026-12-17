// What starts background tasks and what stands in their way: the New task
// menu (the built-in kinds and the user's own profiles), the note shown while
// tasks can't run (AI off, no key, privacy notice), and the live region that
// tells screen readers when a task's phase starts or finishes. Shared by the
// side bar's task list and the Agents tab.

import { useEffect, useRef, useState } from "react";
import { ClipboardCheck, Glyph, ListTodo, MessageSquareReply, Pencil, UserCog, Wrench } from "../../components/icons";
import { Button } from "../../components/Dialog";
import type { MenuItem } from "../../components/Menu";
import { profilesApi, type AgentProfile, type RunSummary } from "../../lib/agentsApi";
import { toast, useUi } from "../../ui";
import type { Access } from "../aiAccess";
import { useAiSettings } from "../aiPrefs";
import { openPaperTab } from "../paper/openPaper";
import { errorText, startFixerRun, startRun } from "./actions";
import { newTaskKind, openAgentDialog } from "./dialogStore";
import { phaseAnnouncements, type PhaseMemory } from "./progress/progressModel";

/** The latest phase change of the runs, for the live region ("Review paper: Reviewers started"). */
export function usePhaseAnnouncer(list: RunSummary[]): string {
  const memory = useRef<PhaseMemory>({});
  const [text, setText] = useState("");
  useEffect(() => {
    const { lines, memory: next } = phaseAnnouncements(memory.current, list);
    memory.current = next;
    if (lines.length) setText(lines.join(". "));
  }, [list]);
  return text;
}

/** Visually hidden; announces phase changes only, never streamed text. */
export function RunAnnouncer({ text }: { text: string }) {
  return (
    <div aria-live="polite" aria-atomic="true" role="status" className="sr-only">
      {text}
    </div>
  );
}

/** The agent profiles of the project and the user. */
export function useProfiles(project: string): AgentProfile[] {
  const [profiles, setProfiles] = useState<AgentProfile[]>([]);
  useEffect(() => {
    let live = true;
    profilesApi.list(project).then(
      (v) => live && setProfiles(v.profiles),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [project]);
  return profiles;
}

/** The New task menu's items. */
export function useNewTaskItems(project: string): (MenuItem | "divider")[] {
  const profiles = useProfiles(project);
  const own = profiles.filter((p) => p.source !== "builtin" && p.kind !== "chat");

  const startProfile = (p: AgentProfile) => {
    if (p.kind === "fixer") void startRun(project, { kind: "fixer", profileId: p.id, prompt: "", options: { title: p.name } });
    else if (p.kind === "reviewer") openAgentDialog({ type: "review", profile: p });
    else openAgentDialog({ type: "new", kind: newTaskKind(p.kind), profile: p });
  };

  const items: (MenuItem | "divider")[] = [
    { label: "Write a paper…", hint: "From your idea and results to a first draft", icon: <Glyph name="edit" />, onSelect: openPaperTab },
    { label: "Fix compile errors", hint: "Compiles, fixes and checks again", icon: <Wrench />, onSelect: () => void startFixerRun() },
    { label: "Review paper…", hint: "Reviews it like a venue's reviewers", icon: <ClipboardCheck />, onSelect: () => openAgentDialog({ type: "review" }) },
    { label: "Respond to reviewers…", hint: "Plans and drafts your response letter", icon: <MessageSquareReply />, onSelect: () => openAgentDialog({ type: "new", kind: "rebuttal" }) },
    { label: "Polish the writing…", hint: "Rewrites stiff passages, section by section", icon: <Pencil />, onSelect: () => openAgentDialog({ type: "new", kind: "polish" }) },
    { label: "Custom task…", hint: "Tell it what to do, attach files", icon: <ListTodo />, onSelect: () => openAgentDialog({ type: "new", kind: "task" }) },
  ];
  if (own.length) {
    items.push("divider");
    for (const p of own) items.push({ label: p.name, hint: p.description || undefined, icon: <UserCog />, onSelect: () => startProfile(p) });
  }
  return items;
}

const toAiSettings = () => useUi.getState().openSettings("ai");

/**
 * What stops tasks from running (AI off, no key, privacy notice), with the way out.
 * `className` is its spacing, so it can sit in a list or on a page.
 */
export function AccessNote({ access, onAccepted, className = "" }: { access: Access; onAccepted: () => void; className?: string }) {
  const [busy, setBusy] = useState(false);
  if (access.state === "loading" || access.state === "ready") return null;
  if (access.state === "off")
    return (
      <section className={className}>
        <p>AI is turned off in Settings, so background tasks can't run.</p>
        <Button className="mt-2" onClick={toAiSettings}>
          Open Settings
        </Button>
      </section>
    );
  if (access.state === "noKey")
    return (
      <section className={className}>
        <p>Background tasks need your own {access.provider.label} key. Add it in Settings{access.provider.id === "nvidia" ? " (NVIDIA keys are free)" : ""}.</p>
        <Button className="mt-2" onClick={toAiSettings}>
          Add a key
        </Button>
      </section>
    );
  const accept = async () => {
    setBusy(true);
    try {
      await useAiSettings.getState().update({ acceptNotice: access.provider.id });
      onAccepted();
    } catch (err) {
      toast(errorText(err), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className={className}>
      <p className="font-semibold">Before a task works with {access.provider.label}</p>
      <p className="mt-1 text-muted">While a task runs, Texo sends {access.provider.label}:</p>
      <ul className="mt-1 list-disc pl-5 text-muted">
        <li>what you asked for, and the files and pictures you attach,</li>
        <li>the project files it reads (it changes them only on a private copy),</li>
        <li>compile errors and logs from its test compiles.</li>
      </ul>
      <p className="mt-1 text-muted">
        Paper and web lookups go to those services (arXiv, Crossref, Semantic Scholar, doi.org, OpenAlex, pages it opens, and a search service if you set one up). Your API key stays on
        this computer, and nothing in your files changes until you accept it.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button variant="primary" disabled={busy} onClick={() => void accept()}>
          OK, let tasks run
        </Button>
        <Button variant="ghost" onClick={toAiSettings}>
          Settings
        </Button>
      </div>
    </section>
  );
}
