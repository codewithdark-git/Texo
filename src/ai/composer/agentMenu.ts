// The agents the chat box can start and the skills it can send with a
// message, kept apart from React so the rules
// are tested: the list (the built-ins and the user's own profiles), each
// one's "/slug", the "/" menu as you type, and what Enter does in agent
// mode: start the run straight away, or open the agent's setup dialog when
// it needs more than the typed words.

import type { AgentProfile, Attachment, RunContext, StartRequest } from "../../lib/agentsApi";
import type { ChatCurrentFile, ChatMessage } from "../../lib/chatApi";
import type { AgentDialog } from "../agents/dialogStore";
import { newTaskKind } from "../agents/dialogStore";
import type { InstalledSkill } from "../../lib/skillsApi";
import { enabledSkills } from "../../skills/skillsLogic";
import { base64Of, MAX_RUN_ATTACHMENTS } from "../agents/runAttachments";
import type { DraftAttachment } from "../chat/chatStore";
import type { ReadyAttachment } from "../chat/readAttachment";

export type AgentIcon = "write" | "fix" | "review" | "respond" | "polish" | "task" | "custom" | "skill";

/** One agent in the "+" menu and the "/" menu, or a skill in the "/" menu. */
export interface AgentEntry {
  /** Stable key: "write", "fix", "review", "respond", "polish", "task", "profile:<id>" or "skill:<name>". */
  id: string;
  /** What follows the "/" (lowercase letters, digits and dashes). */
  slug: string;
  label: string;
  hint: string;
  icon: AgentIcon;
  /** The run kind it starts; empty for a skill. */
  kind: string;
  /** A custom agent from Settings ▸ AI ▸ Agents. */
  profile?: AgentProfile;
  /** A skill: Enter sends the message to the chat with its instructions. */
  skill?: string;
}

export const BUILT_IN_AGENTS: readonly AgentEntry[] = [
  { id: "write", slug: "write", label: "Write a paper", hint: "From your idea and results to a first draft", icon: "write", kind: "paper" },
  { id: "fix", slug: "fix", label: "Fix compile errors", hint: "Compiles, fixes and checks again", icon: "fix", kind: "fixer" },
  { id: "review", slug: "review", label: "Review paper", hint: "Reviews it like a venue's reviewers", icon: "review", kind: "reviewer" },
  { id: "respond", slug: "respond", label: "Respond to reviewers", hint: "Plans and drafts your response letter", icon: "respond", kind: "rebuttal" },
  { id: "polish", slug: "polish", label: "Polish the writing", hint: "Rewrites stiff passages, section by section", icon: "polish", kind: "polish" },
  { id: "task", slug: "task", label: "Custom task", hint: "Tell it what to do, attach files", icon: "task", kind: "task" },
];

/** A name as a "/" command: "My Proof Checker!" → "my-proof-checker". */
export function slugOf(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "");
  return slug || "agent";
}

/** The user's own profiles (not the built-ins, not chat), as the Agents tab's New task menu lists them. */
export function customProfiles(profiles: AgentProfile[]): AgentProfile[] {
  return profiles.filter((p) => p.source !== "builtin" && p.kind !== "chat");
}

/** Every agent the bar offers: the built-ins, then the custom ones, each with a slug of its own. */
export function agentEntries(profiles: AgentProfile[]): AgentEntry[] {
  const out: AgentEntry[] = [...BUILT_IN_AGENTS];
  const taken = new Set(out.map((a) => a.slug));
  for (const p of customProfiles(profiles)) {
    const base = slugOf(p.name);
    let slug = base;
    for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
    taken.add(slug);
    out.push({ id: `profile:${p.id}`, slug, label: p.name, hint: p.description || "Your agent", icon: "custom", kind: String(p.kind), profile: p });
  }
  return out;
}

/** The skills that are on, for the "/" list after the agents. An agent keeps its command when both have the same name. */
export function skillEntries(installed: InstalledSkill[], agents: AgentEntry[]): AgentEntry[] {
  const taken = new Set(agents.map((a) => a.slug));
  return enabledSkills(installed).map((s) => {
    let slug = s.name;
    for (let n = 2; taken.has(slug); n++) slug = `${s.name}-${n}`;
    taken.add(slug);
    return { id: `skill:${s.name}`, slug, label: s.title, hint: s.description, icon: "skill", kind: "", skill: s.name };
  });
}

/**
 * The "/" command being typed: the box starts with "/" and the caret is in
 * the word after it (no space yet). Returns what follows the "/", or null.
 */
export function slashQuery(text: string, caret: number): string | null {
  if (!text.startsWith("/")) return null;
  const word = /^\/([\w-]*)/.exec(text)?.[1] ?? "";
  if (caret < 1 || caret > word.length + 1) return null;
  // "/fix" with more after it on the same word (e.g. "/fix.") isn't a command.
  const next = text.charAt(word.length + 1);
  if (next && !/\s/.test(next)) return null;
  return word.toLowerCase();
}

/** Agents for a "/" query: slugs that start with it first, then names or slugs that contain it. */
export function filterAgents(entries: AgentEntry[], query: string): AgentEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  const starts = entries.filter((a) => a.slug.startsWith(q) || a.label.toLowerCase().startsWith(q));
  const contains = entries.filter((a) => !starts.includes(a) && (a.slug.includes(q) || a.label.toLowerCase().includes(q)));
  return [...starts, ...contains];
}

/** The text once a "/" command is picked: the command goes (it becomes the chip), the rest stays. */
export function dropSlash(text: string): string {
  return text.replace(/^\/[\w-]*\s?/, "");
}

/** An agent typed out in full ("/review " with the space), so the bar can switch to it. */
export function typedAgent(entries: AgentEntry[], text: string): AgentEntry | null {
  const m = /^\/([\w-]+)\s/.exec(text);
  if (!m) return null;
  return entries.find((a) => a.slug === m[1].toLowerCase()) ?? null;
}

/** A chat attachment as an agent run takes it (only ones that have been read). */
export function toRunAttachment(a: DraftAttachment): Attachment {
  if (a.kind === "image" && a.dataUrl) return { name: a.name, mime: a.mime ?? "image/jpeg", dataBase64: base64Of(a.dataUrl) };
  return { name: a.name, mime: a.mime ?? "text/plain", text: a.text ?? "" };
}

/** A chat attachment as the New task dialog lists it (only ones that have been read). */
export function toReadyAttachment(a: DraftAttachment): ReadyAttachment {
  const kind = a.kind ?? (a.dataUrl ? "image" : "text");
  const out: ReadyAttachment = { name: a.name, mime: a.mime ?? (kind === "image" ? "image/jpeg" : "text/plain"), kind, note: a.note ?? "" };
  if (kind === "image" && a.dataUrl) out.dataUrl = a.dataUrl;
  else out.text = a.text ?? "";
  return out;
}

/** Why the bar's attachments can't go with a run, or null when they can. */
export function runAttachmentsProblem(attachments: DraftAttachment[]): string | null {
  return attachments.length > MAX_RUN_ATTACHMENTS ? `You can attach up to ${MAX_RUN_ATTACHMENTS} files to one task. Remove some first.` : null;
}

/** What goes with a task besides the words and files: the chat's model, the open file and the conversation. */
export interface Around {
  model?: string;
  context?: RunContext;
}

const MAX_CHAT_MESSAGES = 12;
const MAX_CHAT_CHARS = 2000;

/** The open file, its selection and the latest chat messages, or nothing when there is none of it. */
export function runContext(file: ChatCurrentFile | undefined, messages: ChatMessage[]): RunContext | undefined {
  const chat = messages
    .filter((m) => m.text.trim())
    .slice(-MAX_CHAT_MESSAGES)
    .map((m) => ({ role: m.role, text: m.text.trim().slice(0, MAX_CHAT_CHARS) }));
  if (!file && !chat.length) return undefined;
  return { ...(file ? { file: file.file } : {}), ...(file?.selection ? { selection: file.selection } : {}), ...(chat.length ? { chat } : {}) };
}

/** What Enter does in agent mode. */
export type AgentAction = { type: "start"; request: StartRequest } | { type: "paper"; idea: string } | { type: "dialog"; dialog: AgentDialog };

/**
 * What starting an agent from the bar does, the same way the Agents tab's
 * New task menu and dialogs would:
 * - Write a paper opens its page with the words as the idea.
 * - Fix compile errors (and custom fixers) start at once; the words, if any, go along as instructions.
 * - Review paper (and custom reviewers) open the review setup: a venue and reviewers must be picked.
 *   The words go into its Focus field.
 * - Respond to reviewers (and custom ones) open their dialog with the words and attachments, so an
 *   earlier Texo review and the model can still be picked.
 * - Polish the writing opens its dialog too, which says what it will take.
 * - Custom task and other custom agents start at once with the words and attachments; with neither
 *   they open their dialog, which asks for them.
 */
export function agentAction(agent: AgentEntry, text: string, attachments: DraftAttachment[], around: Around = {}): AgentAction {
  const prompt = text.trim();
  const readyDrafts = attachments.filter((a) => a.status === "ready");
  const ready = readyDrafts.map(toRunAttachment);
  const p = agent.profile;
  const withFiles = ready.length ? { attachments: ready } : {};
  const named = p && p.name ? { profileName: p.name } : {};
  const { model, context } = around;
  const along = { ...(model ? { model } : {}), ...(context ? { context } : {}) };
  const withPrompt = prompt ? { prompt } : {};

  if (agent.kind === "paper") return { type: "paper", idea: prompt };
  if (agent.kind === "fixer") {
    return { type: "start", request: { kind: "fixer", profileId: p?.id ?? "fixer", prompt, ...withFiles, options: { title: p?.name || "Fix compile errors", ...along } } };
  }
  if (agent.kind === "reviewer") {
    return { type: "dialog", dialog: { type: "review", profile: p ?? null, ...withPrompt, ...along } };
  }
  const kind = newTaskKind(agent.kind);
  if (kind !== "task" || (!prompt && !ready.length)) {
    const seeded = readyDrafts.length ? { attachments: readyDrafts.map(toReadyAttachment) } : {};
    return { type: "dialog", dialog: { type: "new", kind, profile: p ?? null, ...withPrompt, ...seeded, ...along } };
  }
  // A custom agent of a kind the bar doesn't know: the profile fills in the kind.
  const own = agent.kind !== "task" && p ? "" : "task";
  return { type: "start", request: { kind: own, profileId: p?.id ?? null, prompt, ...withFiles, options: { ...named, ...along } } };
}

/**
 * What the bar's agent button says: "Set up" when Enter would only open the
 * agent's setup dialog (reviewers, Respond to reviewers, a task with nothing
 * to go on), "Start" when it starts the run.
 */
export function agentStartLabel(agent: AgentEntry, text: string, attachments: DraftAttachment[]): { setup: boolean; short: string; full: string } {
  const setup = agentAction(agent, text, attachments).type !== "start";
  const short = setup ? "Set up" : "Start";
  return { setup, short, full: `${short} ${agent.label}` };
}

/** The grey hint text in agent mode, or with a skill. */
export function agentPlaceholder(agent: AgentEntry): string {
  if (agent.skill) return "What should it do with this skill? Enter sends it to the chat.";
  switch (agent.kind) {
    case "paper":
      return "Your idea in a few sentences (optional). Enter opens the page where you add your results.";
    case "fixer":
      return "Anything the fixer should know (optional). Enter starts it.";
    case "reviewer":
      return "What the reviewers should look at (optional). Enter opens the setup.";
    case "rebuttal":
      return "Paste the reviews or attach them. Enter opens the setup.";
    case "polish":
      return "Which parts, and how it should sound (optional). Enter opens the setup.";
    default:
      return "What should the agent do? Enter starts it.";
  }
}
