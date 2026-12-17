// The chat box: the one place to write to the chat and to start a task with
// your own words. It sits at the bottom of the chat, in the side bar or in the
// Chat tab (never both). Enter sends to the open chat; while an answer is
// written, Send becomes Stop. Ctrl+J focuses it from anywhere.
//
// "@" adds a project file to the message and "/" at the start picks an agent
// or a skill: a line above the words then names it. Enter starts an agent with
// them (and the attachments) in a tab of its own, or opens its dialog when it
// needs more; with a skill it sends them to the chat with its instructions.
// The "+" menu has files, pictures and the same agents.

import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type FocusEvent, type KeyboardEvent, type RefObject } from "react";
import { Glyph, FileIcon, Loader2 } from "../../components/icons";
import type { AiProviderInfo } from "../../lib/api";
import { useUi, toast } from "../../ui";
import { useWorkspace } from "../../workspace/store";
import { getActiveEditor } from "../../workspace/editorBridge";
import { Popover } from "../../components/ui/Popover";
import { KEYS } from "../../commands/shortcuts";
import type { Access } from "../aiAccess";
import { listenChatEvents, useChat } from "../chat/chatStore";
import { activeTextFile, attachFiles, CHAT_DROP_ATTR, currentFileContext, dirtyBuffers } from "../chat/composerActions";
import { ModelPicker } from "../chat/Composer";
import { applyMention, mentionableFiles, mentionQuery, suggestMentions } from "../chat/mentions";
import { buildSendInput } from "../chat/sendInput";
import { agentEntries, agentPlaceholder, agentStartLabel, dropSlash, filterAgents, runContext, skillEntries, slashQuery, typedAgent, type AgentEntry } from "./agentMenu";
import { attachProjectFile, startAgentFromBar, useAgentProfiles, useSkillList } from "./barActions";
import {
  composerKey,
  includedFile,
  includeHint,
  includeLabel,
  placeholderFor,
  sendFromBar,
  type EditorContext,
} from "./composerLogic";
import { focusNotice, takeComposerRequest, useComposerRequest } from "./composerFocus";
import { AGENT_ICONS, AgentOption, FileOption, PlusMenu, SUGGEST_LIST_ID, SuggestList, suggestOptionId, type PlusView } from "./composerMenus";
import { changeDraft, draftOf, useComposerDraft } from "./draftStore";

const FILE_ACCEPT = ".pdf,.tex,.ltx,.bib,.sty,.cls,.bst,.txt,.md,.markdown,.csv,.tsv,.json,.yaml,.yml,.xml,.svg,.log,.py,.r,.m";
const IMAGE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/bmp";

/** Three lines to start with, about ten before the box scrolls. */
const MIN_INPUT_PX = 60;
const MAX_INPUT_PX = 200;

const toSettings = (section: "ai" | "agents") => useUi.getState().openSettings(section);

/** What the editor offers right now: the text file in front and its selection. */
function readEditor(): EditorContext {
  const ctx = currentFileContext();
  return { file: ctx?.file ?? null, text: ctx?.text, selection: ctx?.selection ?? null };
}

/** Where Ctrl+J and "focus the chat box" go while there is no box: the one button that leads there. */
export function useSetupFocus(button: RefObject<HTMLElement | null>) {
  const seq = useComposerRequest((s) => s.seq);
  useEffect(() => {
    if (!takeComposerRequest("setup").focus) return;
    const id = requestAnimationFrame(() => button.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [seq, button]);
}

/** Stands in for the box until it can be used. */
function SetupLine({ text, onClick }: { text: string; onClick: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useSetupFocus(button);
  return (
    <div className="shrink-0 px-2.5 pt-1.5 pb-2.5">
      <button
        ref={button}
        type="button"
        onClick={onClick}
        className="flex h-[30px] w-full items-center rounded-sm border border-border-strong px-2 text-left text-sm hover:bg-surface-2"
      >
        <span className="truncate">{text}</span>
      </button>
    </div>
  );
}

/** The box for an access state (split out so each state can be checked on its own). */
export function ComposerBarFor({ access, project }: { access: Access; project: string }) {
  if (access.state === "loading") return null;
  if (access.state === "off" || access.state === "noKey") {
    return <SetupLine text="Set up chat in Settings" onClick={() => toSettings("ai")} />;
  }
  if (access.state === "notice") return <SetupLine text="Read the privacy note to start chatting" onClick={focusNotice} />;
  return <ReadyBar provider={access.provider} project={project} />;
}

function ReadyBar({ provider, project }: { provider: AiProviderInfo; project: string }) {
  const chatId = useChat((s) => s.current?.id ?? "");
  const pending = useChat((s) => (s.current ? s.pending[s.current.id] : undefined));
  const attachments = useChat((s) => s.attachments);
  const choice = useChat((s) => s.modelChoice[chatId]);
  const includeOn = useChat((s) => s.includeContext);
  const active = useWorkspace((s) => s.active);
  const isText = useWorkspace((s) => (s.active ? s.views[s.active]?.kind === "text" : false));
  const files = useWorkspace((s) => s.files);

  const input = useRef<HTMLTextAreaElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const imagePicker = useRef<HTMLInputElement>(null);
  // What the line above the words names: an agent to start, or a skill to send along.
  const { text: draft, agent: named } = useComposerDraft((s) => draftOf(s.drafts, project));
  const agent = named?.skill ? null : named;
  const skill = named?.skill ? named : null;
  const setDraft = (text: string) => changeDraft(project, () => ({ text }));
  const setAgent = (next: AgentEntry | null) => changeDraft(project, () => ({ agent: next }));
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [view, setView] = useState<PlusView>("main");
  const [dragging, setDragging] = useState(false);
  const [editor, setEditor] = useState<EditorContext>(() => ({ file: null, selection: null }));
  const [starting, setStarting] = useState(false);
  const [listPick, setListPick] = useState(0);
  /** The text when Esc closed the "/" or "@" list; it stays closed until the text changes. */
  const [listClosed, setListClosed] = useState<string | null>(null);

  // The chats load and answers are heard wherever the box is.
  useEffect(() => {
    listenChatEvents();
    void useChat.getState().init(project);
  }, [project]);

  const slash = named ? null : slashQuery(draft, caret);
  const slashOpen = slash !== null && draft !== listClosed;
  const mention = agent || slashOpen || !focused || draft === listClosed ? null : mentionQuery(draft, caret);
  // Read the agents again when a menu that lists them opens (new ones may have been added in Settings).
  const profiles = useAgentProfiles(project, menuOpen || slashOpen);
  const entries = useMemo(() => agentEntries(profiles), [profiles]);
  const installed = useSkillList(project, slashOpen);
  const commands = useMemo(() => [...entries, ...skillEntries(installed, entries)], [entries, installed]);
  const matches = useMemo(() => {
    if (!slashOpen) return [];
    const found = filterAgents(commands, slash ?? "");
    return [...found.filter((a) => !a.skill), ...found.filter((a) => a.skill)];
  }, [commands, slash, slashOpen]);
  const mentionable = useMemo(() => mentionableFiles(files), [files]);
  // An "@" that fits no file is just an "@", so no list opens for it.
  const mentioned = mention ? suggestMentions(mentionable, mention.query) : [];
  const listed = slashOpen ? matches.length : mentioned.length;
  const pick = Math.min(listPick, Math.max(0, listed - 1));

  // Grow with the text, up to about ten lines.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(MIN_INPUT_PX, Math.min(MAX_INPUT_PX, el.scrollHeight))}px`;
  }, [draft, named]);

  const reading = attachments.some((a) => a.status === "reading");
  const canSend = agent ? !starting && !reading : !pending && !reading && (draft.trim().length > 0 || attachments.length > 0 || !!skill);
  // The chip follows the editor: no text file open, nothing to include; another file, no selection.
  const editorNow = { file: isText ? active : null, selection: isText && active === editor.file ? editor.selection : null };
  const including = includeOn && !!editorNow.file;

  /** Taking focus: look at the editor once, for the chip and what it sends. */
  const onFocus = () => {
    if (focused) return;
    setEditor(readEditor());
    setFocused(true);
  };
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
  };

  const focusInput = (at?: number) =>
    requestAnimationFrame(() => {
      const el = input.current;
      if (!el) return;
      el.focus();
      const pos = at ?? el.value.length;
      el.setSelectionRange(pos, pos);
      setCaret(pos);
    });

  // Focus or words asked for elsewhere (a starter in the chat, a command, Ctrl+J with the chat closed).
  const request = useComposerRequest((s) => s.seq);
  useEffect(() => {
    const { focus, text } = takeComposerRequest("bar");
    if (text !== null) {
      setAgent(null);
      setDraft(text);
      setListClosed(null);
    }
    if (focus || text !== null) focusInput();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  const chooseAgent = (entry: AgentEntry, rest = draft) => {
    setAgent(entry);
    setDraft(rest);
    setMenuOpen(false);
    setView("main");
    setListClosed(null);
    focusInput();
  };

  const chooseFile = (path: string) => {
    if (!mention) return;
    const out = applyMention(draft, mention, caret, path);
    setDraft(out.text);
    setListPick(0);
    focusInput(out.caret);
  };

  const leaveAgent = () => {
    setAgent(null);
    focusInput(0);
  };

  const sendChat = () => {
    const store = useChat.getState();
    // Until the project's chats are listed and the last one is open, a send
    // would start a new chat that the opening one then hides.
    if (store.project !== project || !store.listLoaded || store.loadingChat) {
      toast("The chat is still loading. Try again in a moment.", "info");
      return;
    }
    if (store.current && store.pending[store.current.id]) return;
    const text = draft;
    const currentFile = includedFile(store.includeContext && !!activeTextFile(), readEditor());
    const message = buildSendInput({ text, attachments: store.attachments, currentFile, dirtyBuffers: dirtyBuffers(), model: choice, skill: skill?.skill });
    changeDraft(project, () => ({ text: "", agent: null }));
    void sendFromBar(useChat, () => store.send(message)).then((failed) => {
      // Nothing is lost: the words come back unless something new was typed.
      if (failed) changeDraft(project, (now) => ({ text: now.text || text, agent: now.agent ?? skill }));
    });
  };

  const startAgent = async (entry: AgentEntry) => {
    setStarting(true);
    try {
      const text = draft;
      const files = useChat.getState().attachments;
      // A setup dialog took the words and files: once it starts the run, the box lets go of them
      // (but keeps anything typed or attached meanwhile).
      const onDialogStarted = () => {
        changeDraft(project, (now) => ({ text: now.text === text ? "" : now.text, agent: now.agent?.id === entry.id ? null : now.agent }));
        for (const a of files) useChat.getState().removeAttachment(a.id);
      };
      const outcome = await startAgentFromBar(project, entry, text, files, onDialogStarted, {
        model: choice,
        context: runContext(includedFile(useChat.getState().includeContext && !!activeTextFile(), readEditor()), useChat.getState().current?.messages ?? []),
      });
      // Started: let go of what was sent, but keep anything typed or attached while it started.
      if (outcome === "started") onDialogStarted();
    } finally {
      setStarting(false);
    }
  };

  const submit = () => {
    if (!canSend) return;
    if (agent) void startAgent(agent);
    else sendChat();
  };

  const backToEditor = () => {
    input.current?.blur();
    getActiveEditor()?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    const plain = !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;
    if (slashOpen || mentioned.length > 0) {
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && listed) {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        setListPick((pick + step + listed) % listed);
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && plain && listed) {
        e.preventDefault();
        if (slashOpen) chooseAgent(matches[pick], dropSlash(draft));
        else chooseFile(mentioned[pick]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setListClosed(draft);
        return;
      }
    }
    if (named && e.key === "Backspace" && plain && e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0) {
      e.preventDefault();
      leaveAgent();
      return;
    }
    const action = composerKey({ key: e.key, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey });
    if (action === "send") {
      e.preventDefault();
      submit();
    } else if (action === "blur") {
      e.preventDefault();
      // Esc in agent mode with nothing typed leaves agent mode first.
      if (named && !draft) leaveAgent();
      else backToEditor();
    }
  };

  const onChange = (value: string, at: number) => {
    setDraft(value);
    setCaret(at);
    setListPick(0);
    if (listClosed !== null && value !== listClosed) setListClosed(null);
    // "/review " typed out in full switches to that agent or skill.
    if (!named) {
      const typed = typedAgent(commands, value);
      if (typed) chooseAgent(typed, dropSlash(value));
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = [...e.clipboardData.files];
    if (!pasted.length) return;
    if (!e.clipboardData.getData("text/plain")) e.preventDefault();
    attachFiles(pasted);
  };
  const hasFiles = (e: DragEvent) => [...e.dataTransfer.types].includes("Files");

  const openMenu = (open: boolean) => {
    setMenuOpen(open);
    if (!open) setView("main");
  };

  const status = !agent && pending ? (pending.stopping ? "Stopping…" : "Answering…") : null;
  const ask = placeholderFor(editorNow, including);
  const placeholder = named ? agentPlaceholder(named) : focused ? `${ask}. Type / for agents and skills, @ for files.` : `${ask} (${KEYS["chat.focus"]})`;
  // Whether Enter starts the run or only opens its setup, from what would go with it now.
  const start = agent ? agentStartLabel(agent, draft, attachments) : null;
  const listOpen = listed > 0;
  const picked = slashOpen ? matches[pick]?.label : mentioned[pick];
  const spoken = listOpen
    ? `${picked}. ${listed} ${slashOpen ? "agents and skills" : "files"}, arrows to move, Enter to pick.`
    : slashOpen
      ? "No agent or skill by that name."
      : (status ?? (agent ? `Enter starts ${agent.label}` : skill ? `Enter sends it with the skill ${skill.label}` : ""));

  const picker = (ref: RefObject<HTMLInputElement | null>, accept: string) => (
    <input
      ref={ref}
      type="file"
      multiple
      accept={accept}
      className="hidden"
      onChange={(e) => {
        if (e.target.files) attachFiles([...e.target.files]);
        e.target.value = "";
      }}
    />
  );
  /** The menu closes under the file dialog: focus goes back to the box, not the page. */
  const browse = (ref: RefObject<HTMLInputElement | null>) => {
    openMenu(false);
    focusInput();
    ref.current?.click();
  };

  return (
    <div className="relative mx-2.5 mt-1.5 mb-2.5 shrink-0 text-sm">
      {slashOpen && (
        <SuggestList
          label="Agents and skills"
          items={matches}
          pick={pick}
          empty={`No agent or skill called “/${slash ?? ""}”. Enter sends it to the chat.`}
          keyOf={(a) => a.id}
          render={(a) => <AgentOption agent={a} />}
          onPick={(a) => chooseAgent(a, dropSlash(draft))}
          onHover={setListPick}
        />
      )}
      {mentioned.length > 0 && (
        <SuggestList label="Project files" items={mentioned} pick={pick} keyOf={(f) => f} render={(f) => <FileOption path={f} />} onPick={chooseFile} onHover={setListPick} />
      )}
      <div
        {...{ [CHAT_DROP_ATTR]: "" }}
        onFocus={onFocus}
        onBlur={onBlur}
        onDragOver={(e) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          setDragging(false);
          if (!hasFiles(e)) return;
          e.preventDefault();
          attachFiles([...e.dataTransfer.files]);
        }}
        className={`rounded-md border bg-input ${dragging ? "border-accent" : "border-border-strong focus-within:border-accent"}`}
      >
        {picker(filePicker, FILE_ACCEPT)}
        {picker(imagePicker, IMAGE_ACCEPT)}
        {attachments.length > 0 && <AttachmentList />}
        {named && (
          <div className="flex h-[30px] items-center gap-1.5 border-b border-border pr-1 pl-2" title={named.hint}>
            <Glyph name={AGENT_ICONS[named.icon]} className="text-muted" />
            <span className="min-w-0 flex-1 truncate">
              {named.label} <span className="font-mono text-xs text-muted">/{named.slug}</span>
            </span>
            <button
              type="button"
              aria-label={skill ? `Send without ${named.label}` : `Leave ${named.label}`}
              title={skill ? "Send without the skill (Backspace at the start)" : "Back to chat (Backspace at the start)"}
              onClick={leaveAgent}
              className="grid size-[26px] shrink-0 place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-text"
            >
              <Glyph name="close" />
            </button>
          </div>
        )}
        {/* The frame around it shows the focus. */}
        <textarea
          ref={input}
          rows={3}
          value={draft}
          aria-label={agent ? `Instructions for ${agent.label}` : "Message"}
          aria-keyshortcuts="Control+J"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={listOpen}
          aria-controls={listOpen ? SUGGEST_LIST_ID : undefined}
          aria-activedescendant={listOpen ? suggestOptionId(pick) : undefined}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value, e.target.selectionStart)}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          style={{ minHeight: MIN_INPUT_PX, maxHeight: MAX_INPUT_PX }}
          className="block w-full resize-none bg-transparent px-2 pt-1.5 leading-[18px] outline-none! placeholder:text-muted"
        />

        <div className="flex h-[30px] min-w-0 items-center gap-1 px-1">
          <Popover
            open={menuOpen}
            onOpenChange={openMenu}
            label="Add to the message"
            role="menu"
            side="top"
            align="start"
            width={230}
            panelClassName="py-1"
            trigger={
              <button
                type="button"
                aria-label="Add to the message"
                title="Add files, pictures or an agent"
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => openMenu(!menuOpen)}
                className="grid size-[26px] shrink-0 place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-text"
              >
                <Glyph name="add" />
              </button>
            }
          >
            <PlusMenu
              view={view}
              onView={setView}
              files={files}
              entries={entries}
              current={agent}
              onComputerFile={() => browse(filePicker)}
              onImages={() => browse(imagePicker)}
              onProjectFile={(f) => {
                openMenu(false);
                void attachProjectFile(project, f);
                focusInput();
              }}
              onAgent={(a) => chooseAgent(a)}
              onManage={() => {
                openMenu(false);
                toSettings("agents");
              }}
            />
          </Popover>

          {!agent && (
            <button
              type="button"
              disabled={!editorNow.file}
              aria-pressed={including}
              onClick={() => useChat.getState().setIncludeContext(!includeOn)}
              title={includeHint(editorNow, including)}
              className="inline-flex h-7 min-w-0 shrink items-center gap-1 rounded-sm px-1 text-xs text-muted enabled:hover:bg-surface-2 enabled:hover:text-text disabled:opacity-50"
            >
              <Glyph name={including ? "check" : "circle-slash"} size={14} />
              <span className="truncate">{includeLabel(editorNow)}</span>
            </button>
          )}
          <span className="flex-1" />
          {!agent && <ModelPicker provider={provider} disabled={!!pending} className="max-w-[35%]" />}

          {agent ? (
            <button
              type="button"
              onClick={submit}
              disabled={!canSend}
              aria-label={start?.full}
              title={`${start?.full} (Enter)`}
              className="flex h-7 shrink-0 items-center gap-1 rounded-sm bg-accent px-2 text-xs text-accent-ink hover:bg-accent-strong disabled:opacity-50"
            >
              {starting && <Loader2 size={12} className="animate-spin" />}
              {start?.short}
            </button>
          ) : pending ? (
            <button
              type="button"
              onClick={() => void useChat.getState().stop()}
              disabled={pending.stopping}
              aria-label="Stop the answer"
              title="Stop the answer"
              className="grid size-[26px] shrink-0 place-items-center rounded-sm text-text hover:bg-surface-2 disabled:opacity-50"
            >
              <Glyph name="debug-stop" />
            </button>
          ) : (
            <button
              type="button"
              onClick={submit}
              disabled={!canSend}
              aria-label="Send"
              title={reading ? "Reading attachments…" : "Send (Enter). Shift+Enter starts a new line."}
              className="grid size-[26px] shrink-0 place-items-center rounded-sm text-accent enabled:hover:bg-surface-2 disabled:text-muted disabled:opacity-60"
            >
              <Glyph name="send" />
            </button>
          )}
        </div>
      </div>
      <span className="sr-only" aria-live="polite">
        {spoken}
      </span>
    </div>
  );
}

/** The files waiting to go with the next message or task, one per row. */
function AttachmentList() {
  const attachments = useChat((s) => s.attachments);
  return (
    <ul aria-label="Attachments" className="max-h-28 overflow-y-auto border-b border-border py-0.5">
      {attachments.map((a) => (
        <li key={a.id} title={a.note ?? a.name} className="flex h-7 items-center gap-1.5 pr-1 pl-2 text-xs">
          {a.status === "reading" ? (
            <Loader2 size={14} className="shrink-0 animate-spin text-muted" />
          ) : a.kind === "image" && a.dataUrl ? (
            <img src={a.dataUrl} alt="" className="size-4 shrink-0 object-cover" />
          ) : (
            <FileIcon path={a.name} />
          )}
          <span className="min-w-0 flex-1 truncate">{a.status === "reading" ? `${a.name} (reading…)` : a.name}</span>
          <button
            type="button"
            aria-label={`Remove ${a.name}`}
            title="Remove"
            onClick={() => useChat.getState().removeAttachment(a.id)}
            className="grid size-[18px] shrink-0 place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-text"
          >
            <Glyph name="close" size={14} />
          </button>
        </li>
      ))}
    </ul>
  );
}
