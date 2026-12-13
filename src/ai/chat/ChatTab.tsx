// The chat about the open project. ChatBody is the chat itself, shared by the
// side bar and the Chat editor tab: the messages, the box you write in, and
// every state around them in plain words (AI off, no key, the privacy notice,
// offline, rate limited, errors with "Try again"). ChatTab is the tab: a row
// with the chat's name and the list of chats, then the same body in a
// readable column.

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Glyph } from "../../components/icons";
import { type AiProviderInfo } from "../../lib/api";
import { useUi, toast } from "../../ui";
import { Button } from "../../components/Dialog";
import { useAiSettings } from "../aiPrefs";
import { useChat, type SendFailure } from "./chatStore";
import { ChatHistory } from "./ChatHistory";
import { MessageList } from "./Messages";
import "./chat.css";
import { useAiTabs } from "../tabs/aiTabsStore";
import { useLayout } from "../../workspace/layoutStore";
import { useWorkspace } from "../../workspace/store";
import { useAccess } from "../aiAccess";
import { ComposerBarFor, useSetupFocus } from "../composer/AiComposerBar";
import { focusComposer, focusNotice, queueComposerText, takeNoticeRequest, useComposerRequest } from "../composer/composerFocus";

function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

const toAiSettings = () => useUi.getState().openSettings("ai");

/** The chat's column: as wide as the side bar, and readable in a wide tab. */
export const columnClass = "mx-auto w-full max-w-3xl px-5";

/** What to do before there can be a chat. Ctrl+J lands on its button. */
function SetupNote({ children, action, more }: { children: ReactNode; action: string; more?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  return (
    <div ref={box} className={`${columnClass} py-2 text-sm`}>
      <p>{children}</p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <Button variant="primary" onClick={toAiSettings}>
          {action}
        </Button>
        {more}
      </div>
      <SetupFocus box={box} />
    </div>
  );
}

/** Puts Ctrl+J on the note's first button. Apart, so the button is there when it looks for it. */
function SetupFocus({ box }: { box: RefObject<HTMLElement | null> }) {
  const button = useRef<HTMLElement | null>(null);
  useEffect(() => {
    button.current = box.current?.querySelector("button") ?? null;
  });
  useSetupFocus(button);
  return null;
}

function Notice({ provider, onAccepted }: { provider: AiProviderInfo; onAccepted: () => void }) {
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLElement>(null);
  // "Read the privacy note" (or a starter picked before reading it) brings focus here.
  const asked = useComposerRequest((s) => s.seq);
  useEffect(() => {
    if (!takeNoticeRequest()) return;
    const id = requestAnimationFrame(() => {
      box.current?.scrollIntoView({ block: "nearest" });
      box.current?.querySelector<HTMLButtonElement>("button:not([disabled])")?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [asked]);
  const accept = async () => {
    setBusy(true);
    try {
      await useAiSettings.getState().update({ acceptNotice: provider.id });
      onAccepted();
    } catch (err) {
      toast(err && typeof err === "object" && "message" in err ? String(err.message) : "Texo couldn't save that.", "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section ref={box} aria-label="AI privacy note" className="max-h-[70%] shrink-0 overflow-y-auto border-t border-border text-sm">
      <div className={`${columnClass} py-3`}>
        <p className="font-semibold">Before you chat with {provider.label}</p>
        <p className="mt-1">When you send a message, Texo sends {provider.label}:</p>
        <ul className="mt-1 list-disc pl-5">
          <li>your message, and the earlier messages of this chat,</li>
          <li>files and pictures you attach, and files you mention with @,</li>
          <li>the open file or the selected lines, when "Include" is on,</li>
          <li>parts of project files it reads to answer (it can't change them),</li>
          <li>paper and web lookups it makes go to those services (OpenAlex, Crossref, arXiv, Semantic Scholar, doi.org, web pages it opens, and a search service if you set one up).</li>
        </ul>
        <p className="mt-1">Your API key stays on this computer. Nothing is sent until you press Send.</p>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <Button variant="primary" disabled={busy} onClick={() => void accept()}>
            OK, start chatting
          </Button>
          <Button onClick={toAiSettings}>Settings</Button>
        </div>
        <SetupFocus box={box} />
      </div>
    </section>
  );
}

/** Seconds left of a rate-limit wait, counting down. */
function useCountdown(f: SendFailure | null): number {
  const [now, setNow] = useState(() => Date.now());
  const wait = f?.kind === "rateLimited" ? (f.retryAfter ?? 0) : 0;
  useEffect(() => {
    if (!wait) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [f, wait]);
  if (!f || !wait) return 0;
  return Math.max(0, Math.ceil((f.at + wait * 1000 - now) / 1000));
}

const SETTINGS_KINDS = ["noKey", "badKey", "disabled", "forbidden", "payment"];

function FailureBanner({ failure, recheck }: { failure: SendFailure; recheck: () => void }) {
  const retry = useChat((s) => s.retry);
  const dismiss = useChat((s) => s.dismissFailure);
  const left = useCountdown(failure);
  const text =
    failure.kind === "rateLimited"
      ? `The AI service is getting too many requests. ${left > 0 ? `You can try again in ${left} s.` : "Try again now."}`
      : failure.kind === "offline"
        ? "Texo can't reach the AI service. Check your internet connection, then try again."
        : failure.kind === "busy"
          ? "This chat is still answering. Wait for it, or press Stop first."
          : failure.message;
  // Once per failure (recheck is stable): the access check it starts must be allowed to finish (FE-3).
  useEffect(() => {
    if (failure.kind === "noticeRequired" || failure.kind === "noKey" || failure.kind === "disabled") recheck();
  }, [failure.at, failure.kind, recheck]);
  const toSettings = SETTINGS_KINDS.includes(failure.kind);
  return (
    <div role="alert" className="shrink-0 border-t border-border text-sm">
      <div className={`${columnClass} flex items-start gap-2 py-2 pr-2`}>
        <Glyph name="error" className="mt-0.5 text-danger" />
        <div className="min-w-0 flex-1">
          <p className="break-words">{text}</p>
          {toSettings ? (
            <button type="button" onClick={toAiSettings} className="text-link hover:underline">
              Open Settings
            </button>
          ) : (
            failure.request.chatId &&
            failure.kind !== "busy" && (
              <button type="button" disabled={left > 0} onClick={() => void retry()} className="text-link hover:underline disabled:text-muted disabled:no-underline">
                Try again
              </button>
            )
          )}
        </div>
        <button type="button" aria-label="Dismiss" title="Dismiss" onClick={dismiss} className="grid size-[26px] shrink-0 place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-text">
          <Glyph name="close" />
        </button>
      </div>
    </div>
  );
}

const STARTERS = ["Summarise my paper in five sentences.", "What is unclear in my introduction?", "Suggest a better title.", "Check my abstract for grammar."];

function EmptyChat({ onStarter }: { onStarter: (text: string) => void }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className={`${columnClass} py-2 text-sm`}>
        <p>Ask about your paper, or for help with a passage. It can read your project but never changes it; for changes it suggests a task you can run. Answers can be wrong, so check them.</p>
        <p className="mt-3 mb-0.5 text-muted">For example</p>
        <ul>
          {STARTERS.map((s) => (
            <li key={s}>
              <button type="button" onClick={() => onStarter(s)} className="py-0.5 text-left text-link hover:underline">
                {s}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** The messages and the box to write in. Only one may be on screen at a time. */
export function ChatBody({ project }: { project: string }) {
  const [access, recheck] = useAccess();
  const online = useOnline();
  const current = useChat((s) => s.current);
  const pending = useChat((s) => (s.current ? s.pending[s.current.id] : undefined));
  const failure = useChat((s) => s.failure);
  const listError = useChat((s) => s.listError);
  const loadingChat = useChat((s) => s.loadingChat);

  useEffect(() => {
    void useChat.getState().init(project);
  }, [project]);

  if (access.state === "loading") return <div className="flex-1" />;
  if (access.state === "off") return <SetupNote action="Open Settings">AI is turned off. Turn it on in Settings to chat about your paper.</SetupNote>;
  if (access.state === "noKey") {
    const p = access.provider;
    return (
      <SetupNote action="Add a key" more={p.keyUrl && <Button onClick={() => void openUrl(p.keyUrl!)}>Get a key</Button>}>
        {p.howTo || `Chat uses your own ${p.label} key. It stays on this computer.`}
      </SetupNote>
    );
  }

  // Until the privacy note is read there is nowhere to write: a starter waits for it, and focus goes to the note.
  const unread = access.state === "notice";
  const onStarter = (text: string) => {
    if (unread) {
      queueComposerText(text);
      focusNotice();
    } else focusComposer(text);
  };
  const failureHere = failure && (failure.chatId === (current?.id ?? "") || failure.chatId === "") ? failure : null;
  const messages = current?.messages ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!online && (
        <p role="status" className="flex shrink-0 gap-2 border-b border-border px-5 py-1.5 text-sm">
          <Glyph name="warning" className="mt-px text-warning" />
          <span>You're offline. Messages can't be answered until you're back online.</span>
        </p>
      )}
      {listError && !current && (
        <p role="alert" className="shrink-0 px-5 py-1.5 text-sm text-danger">
          {listError}
        </p>
      )}
      {loadingChat ? (
        <div className="flex-1" />
      ) : messages.length === 0 && !pending ? (
        <EmptyChat onStarter={onStarter} />
      ) : (
        <MessageList messages={messages} pending={pending} />
      )}
      {unread && <Notice provider={access.provider} onAccepted={recheck} />}
      {failureHere && <FailureBanner failure={failureHere} recheck={recheck} />}
      {!unread && (
        <div className="mx-auto w-full max-w-3xl shrink-0">
          <ComposerBarFor access={access} project={project} />
        </div>
      )}
    </div>
  );
}

/** The Chat editor tab, with the box to write in: the side bar has none while this is in front. */
/** Moves the chat next to the file it is about. */
function showBeside() {
  const ws = useWorkspace.getState();
  const next = useAiTabs.getState().close("chat", ws.tabs);
  if (next.kind === "file" && next.path !== ws.active) void ws.openFile(next.path);
  useLayout.getState().setChatOpen(true);
  focusComposer();
}

export function ChatTab({ project }: { project: string }) {
  const title = useChat((s) => s.current?.title);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ChatHistory className="mx-auto w-full max-w-3xl shrink-0">
        {({ open, toggle }) => (
          <div className="flex h-10 items-center gap-0.5 pr-3.5 pl-4">
            <button
              type="button"
              aria-haspopup="listbox"
              aria-expanded={open}
              onClick={toggle}
              title="Your chats in this project"
              className="flex h-7 min-w-0 items-center gap-1 rounded-sm px-1 text-left text-sm hover:bg-surface-2"
            >
              <span className="truncate">{title ?? "New chat"}</span>
              <Glyph name="chevron-down" className="text-muted" />
            </button>
            <span className="flex-1" />
            <button
              type="button"
              aria-label="New chat"
              title="New chat"
              onClick={() => useChat.getState().startNew()}
              className="grid size-[26px] shrink-0 place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-text"
            >
              <Glyph name="add" />
            </button>
            <button
              type="button"
              aria-label="Show beside the editor"
              title="Show beside the editor"
              onClick={showBeside}
              className="grid size-[26px] shrink-0 place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-text"
            >
              <Glyph name="layout-sidebar-left" className="-scale-x-100" />
            </button>
          </div>
        )}
      </ChatHistory>
      <ChatBody project={project} />
    </div>
  );
}
