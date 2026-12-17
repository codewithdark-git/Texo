// The chat's message list, as flat blocks named "You" and "Texo": your messages with their pictures and files,
// answers rendered as Markdown (maths, code with Insert / Copy), the tools an
// answer used, notices, errors with "Try again", and suggested tasks.

import { memo, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, type MouseEvent, type ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Glyph, FileIcon, Loader2 } from "../../components/icons";
import { Button } from "../../components/Dialog";
import { suggestedTasks, type ChatMessage, type ProposedTask, type ToolUse } from "../../lib/chatApi";
import { agentsApi } from "../../lib/agentsApi";
import { errorText } from "../../lib/api";
import { toast } from "../../ui";
import { baseName } from "../../workspace/paths";
import { useRunFocus } from "../agents/focusStore";
import { useRuns } from "../agents/runsStore";
import { taskKey, useChat, type PendingAnswer } from "./chatStore";
import { sentAttachments } from "./sentAttachments";
import { dirtyBuffers } from "./composerActions";
import { insertCode } from "./insertCode";
import { isOpenableLink, renderMarkdown } from "./markdown";

/** Clicks on code-block buttons and links inside rendered Markdown. */
function onMarkdownClick(e: MouseEvent<HTMLDivElement>, codes: string[]) {
  const target = e.target as HTMLElement;
  const btn = target.closest<HTMLButtonElement>("button[data-code-action]");
  if (btn) {
    const code = codes[Number(btn.dataset.codeIndex)];
    if (code === undefined) return;
    if (btn.dataset.codeAction === "copy") {
      void navigator.clipboard.writeText(code).then(
        () => toast("Copied.", "success"),
        () => toast("Texo couldn't copy to the clipboard.", "error"),
      );
    } else {
      const file = insertCode(code);
      if (file) toast(`Inserted into ${baseName(file)}. Ctrl+Z takes it out again.`, "success");
      else toast("Open a file in the editor first, then insert.", "info");
    }
    return;
  }
  const link = target.closest<HTMLAnchorElement>("a");
  if (link) {
    e.preventDefault();
    const href = link.getAttribute("href");
    if (isOpenableLink(href)) void openUrl(href).catch(() => toast("Texo couldn't open that link.", "error"));
  }
}

const Markdown = memo(function Markdown({ text, streaming }: { text: string; streaming?: boolean }) {
  const { html, codes } = useMemo(() => renderMarkdown(text), [text]);
  return (
    <div
      className={`chat-md ${streaming ? "chat-caret" : ""}`}
      onClick={(e) => onMarkdownClick(e, codes)}
      // Safe: markdown-it runs with raw HTML off, so this is its own markup and KaTeX's.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});

/** One message: who wrote it, then what it says, with a line under it. */
function Block({ who, dim, children, ...rest }: { who: "You" | "Texo"; dim?: boolean; children: ReactNode; "aria-live"?: "polite" }) {
  return (
    <div className={`border-b border-border last:border-b-0 ${dim ? "opacity-80" : ""}`} {...rest}>
      <div className="mx-auto w-full max-w-3xl px-5 py-2.5">
        <p className="mb-0.5 font-semibold text-strong">{who}</p>
        {children}
      </div>
    </div>
  );
}

/** A file that went with your message. */
function SentFile({ name, title, note }: { name: string; title?: string; note?: string }) {
  return (
    <li title={title ?? name} className="flex min-h-5 items-center gap-1.5">
      <FileIcon path={name} />
      <span className="truncate">
        {name}
        {note}
      </span>
    </li>
  );
}

function UserMessage({ message, sending }: { message: ChatMessage; sending?: boolean }) {
  const attachments = message.attachments ?? [];
  const pictures = attachments.filter((a) => a.kind === "image" && a.dataUrl);
  const files = attachments.filter((a) => a.kind !== "image");
  const context = message.context ?? [];
  return (
    <Block who="You" dim={sending}>
      {message.text && <div className="select-text whitespace-pre-wrap break-words">{message.text}</div>}
      {pictures.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {pictures.map((a, i) => (
            <img key={i} src={a.dataUrl} alt={a.name} title={a.name} className="h-16 max-w-28 border border-border object-cover" />
          ))}
        </div>
      )}
      {files.length + context.length > 0 && (
        <ul aria-label="Sent with it" className="mt-1 text-xs text-muted">
          {files.map((a, i) => (
            <SentFile key={`f${i}`} name={a.name} note={a.truncated ? " (start only)" : ""} />
          ))}
          {context.map((c, i) =>
            c.kind === "skill" ? (
              <li key={`c${i}`} className="flex min-h-5 items-center gap-1.5">
                <Glyph name="extensions" size={14} />
                <span className="truncate">With the skill {c.file}</span>
              </li>
            ) : (
              <SentFile
                key={`c${i}`}
                name={baseName(c.file)}
                title={c.file}
                note={`${c.kind === "selection" && c.startLine ? `, lines ${c.startLine} to ${c.endLine ?? c.startLine}` : ""}${c.truncated ? " (start only)" : ""}`}
              />
            ),
          )}
        </ul>
      )}
    </Block>
  );
}

function ToolList({ tools }: { tools: (ToolUse & { running?: boolean })[] }) {
  if (!tools.length) return null;
  return (
    <ul className="mb-1.5 text-xs text-muted">
      {tools.map((t, i) => (
        <li key={i} className="flex min-h-5 items-center gap-1.5" title={t.summary || t.name}>
          {t.running ? <Loader2 size={14} className="shrink-0 animate-spin" /> : <Glyph name={t.ok ? "check" : "error"} size={14} className={t.ok ? "" : "text-danger"} />}
          <span className="truncate">{t.summary || t.name}</span>
        </li>
      ))}
    </ul>
  );
}

const Aside = ({ children }: { children: ReactNode }) => <p className="mt-1 text-xs text-muted">{children}</p>;

/** "Run as task": hands the suggestion to your Task agent, with the files sent with the question. */
function TaskCard({ task, asked }: { task: ProposedTask; asked?: ChatMessage }) {
  const project = useChat((s) => s.project);
  // Kept in the store, not here: the streaming card is replaced by the saved
  // one, and a reopened chat shows the card again (FE-8).
  const key = useChat((s) => taskKey(s.current?.id ?? "", task));
  const state = useChat((s) => s.startedTasks[key] ?? "idle");
  const run = async () => {
    if (!project || useChat.getState().startedTasks[key]) return;
    const setState = (next: "starting" | "started" | "idle") => useChat.getState().setTaskState(key, next === "idle" ? null : next);
    setState("starting");
    const files = task.files.filter(Boolean);
    const prompt = files.length ? `${task.prompt}\n\nFiles to work on: ${files.join(", ")}` : task.prompt;
    try {
      const started = await agentsApi.start(project, {
        kind: "task",
        profileId: "task",
        prompt,
        ...(asked ? { attachments: sentAttachments(asked) } : {}),
        dirtyBuffers: dirtyBuffers(),
        options: { title: task.prompt.split("\n")[0].slice(0, 80) },
      });
      setState("started");
      toast("Task started. Its changes wait for your review in its tab.", "success");
      useRuns.getState().noteRun(started);
      useRunFocus.getState().focus(started.id);
    } catch (err) {
      setState("idle");
      toast(errorText(err), "error");
    }
  };
  return (
    <section aria-label="Suggested task" className="mt-2.5 border-l-2 border-border-strong pl-3">
      <p className="text-muted">Suggested task</p>
      <p className="select-text whitespace-pre-wrap break-words">{task.prompt}</p>
      {task.files.length > 0 && <p className="mt-0.5 truncate text-xs text-muted">Files: {task.files.join(", ")}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button disabled={state !== "idle"} onClick={() => void run()}>
          {state === "starting" && <Loader2 size={14} className="animate-spin" />}
          {state === "started" ? "Started" : "Run as task"}
        </Button>
        <span className="text-xs text-muted">Nothing changes until you review it.</span>
      </div>
    </section>
  );
}

function AssistantMessage({ message, asked, last }: { message: ChatMessage; asked?: ChatMessage; last: boolean }) {
  const resendLast = useChat((s) => s.resendLast);
  const busy = useChat((s) => (s.current ? !!s.pending[s.current.id] : false));
  return (
    <Block who="Texo">
      <ToolList tools={message.tools ?? []} />
      {message.text && <Markdown text={message.text} />}
      {message.notices?.map((n, i) => (
        <Aside key={i}>{n}</Aside>
      ))}
      {message.stopped && <Aside>Stopped</Aside>}
      {message.error && (
        <div role="alert" className="mt-1 flex items-start gap-2">
          <Glyph name="error" className="mt-0.5 text-danger" />
          <div className="min-w-0 flex-1">
            <p className="break-words">{message.error.message}</p>
            {last && (
              <button type="button" disabled={busy} onClick={() => void resendLast(dirtyBuffers())} className="text-link hover:underline disabled:opacity-50">
                Try again
              </button>
            )}
          </div>
        </div>
      )}
      {suggestedTasks(message).map((t, i) => (
        <TaskCard key={i} task={t} asked={asked} />
      ))}
      {message.model && <Aside>{message.model}</Aside>}
    </Block>
  );
}

function StreamingMessage({ pending }: { pending: PendingAnswer }) {
  const a = pending.answer;
  // Rendering Markdown on every token is wasteful; let React skip frames under load.
  const text = useDeferredValue(a.text);
  return (
    <Block who="Texo" aria-live="polite">
      <ToolList tools={a.tools} />
      {text ? (
        <Markdown text={text} streaming />
      ) : (
        <p className="flex items-center gap-1.5 text-muted">
          <Loader2 size={14} className="animate-spin" /> {pending.stopping ? "Stopping…" : a.tools.some((t) => t.running) ? "Looking things up…" : "Thinking…"}
        </p>
      )}
      {a.notices.map((n, i) => (
        <Aside key={i}>{n}</Aside>
      ))}
      {a.proposedTasks.map((t, i) => (
        <TaskCard key={i} task={t} asked={pending.user} />
      ))}
    </Block>
  );
}

export function MessageList({ messages, pending }: { messages: ChatMessage[]; pending: PendingAnswer | undefined }) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const lastAssistant = messages.length - 1;

  // Follow the answer while the view is at the bottom; leave it alone once the user scrolls up.
  useLayoutEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  });
  useEffect(() => {
    stick.current = true;
  }, [messages.length]);

  return (
    <div
      ref={box}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
      className="min-h-0 flex-1 overflow-y-auto text-sm"
    >
      {messages.map((m, i) =>
        m.role === "user" ? <UserMessage key={m.id} message={m} /> : <AssistantMessage key={m.id} message={m} asked={messages[i - 1]} last={i === lastAssistant} />,
      )}
      {pending && (
        <>
          <UserMessage message={pending.user} sending />
          <StreamingMessage pending={pending} />
        </>
      )}
    </div>
  );
}
