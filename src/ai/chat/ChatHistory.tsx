// The project's chats: a button that opens the list, where a chat can be
// opened, renamed or deleted. The Chat tab shows the open chat's name as the
// button; the side bar has a small one in its title row.

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Codicon, Loader2 } from "../../components/icons";
import { ConfirmDialog, PromptDialog } from "../../components/Dialog";
import { Input } from "../../components/ui/Input";
import { matchesText } from "../../lib/fuzzy";
import { formatRelative } from "../../lib/projects";
import { toast } from "../../ui";
import { focusComposer } from "../composer/composerFocus";
import { useAiPanel } from "../panel/aiPanelStore";
import { useChat } from "./chatStore";

interface ChatHistoryProps {
  /** The button, and whatever sits in the row with it. The list opens under the row. */
  children: (list: { open: boolean; toggle: () => void }) => ReactNode;
  className?: string;
}

const rowButton = "grid size-[22px] shrink-0 place-items-center rounded-[3px] opacity-0 hover:bg-surface focus-visible:opacity-100 group-focus-within:opacity-100 group-hover:opacity-100";

export function ChatHistory({ children, className = "" }: ChatHistoryProps) {
  const chats = useChat((s) => s.chats);
  const current = useChat((s) => s.current);
  const pending = useChat((s) => s.pending);
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [deleting, setDeleting] = useState<{ id: string; title: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const found = chats.filter((c) => matchesText(query, [c.title, c.preview]));
  const listWanted = useAiPanel((s) => s.chatListWanted);

  // "Show all chats" elsewhere in the app opens this list.
  useEffect(() => {
    if (!listWanted) return;
    useAiPanel.setState({ chatListWanted: false });
    setOpen(true);
  }, [listWanted]);

  // Focus goes to the search box; the arrow keys go on into the list.
  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => (list.current?.querySelector<HTMLElement>("input") ?? list.current)?.focus());
    return () => {
      cancelAnimationFrame(id);
      setQuery("");
    };
  }, [open]);

  /** Up/Down move between the chats in the list. */
  const onListKeys = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const options = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]')];
    if (!options.length) return;
    e.preventDefault();
    const at = options.indexOf(document.activeElement as HTMLElement);
    const step = e.key === "ArrowDown" ? 1 : -1;
    options[at < 0 ? (step > 0 ? 0 : options.length - 1) : (at + step + options.length) % options.length]?.focus();
  };

  /** Enter opens the first chat found; Esc clears the words before it closes the list. */
  const onSearchKeys = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && query.trim() && found[0]) {
      e.preventDefault();
      show(found[0].id);
    } else if (e.key === "Escape" && query) {
      e.stopPropagation();
      setQuery("");
    }
  };

  const show = (id: string) => {
    setOpen(false);
    void useChat.getState().open(id);
    // The row that had focus goes away with the list.
    focusComposer();
  };

  /** Closes the list with focus on its button, where the dialog opened next gives it back. */
  const leaveList = () => {
    box.current?.querySelector<HTMLElement>('[aria-haspopup="listbox"]')?.focus();
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) leaveList();
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);

  return (
    <div ref={box} className={`relative ${className}`}>
      {children({ open, toggle: () => setOpen((o) => !o) })}
      {open && (
        <div
          ref={list}
          tabIndex={-1}
          onKeyDown={onListKeys}
          className="texo-menu absolute inset-x-2 top-full z-30 max-h-80 max-w-md overflow-y-auto rounded-lg border border-border-strong bg-surface py-1 text-[13px] shadow-[var(--shadow-pop)]"
        >
          {chats.length === 0 && <p className="px-3 py-1 text-muted">No chats yet. Your first message starts one.</p>}
          {chats.length > 0 && (
            <div className="px-2 pb-1">
              <Input type="search" value={query} aria-label="Search chats" placeholder="Search chats" onChange={(e) => setQuery(e.target.value)} onKeyDown={onSearchKeys} />
            </div>
          )}
          {chats.length > 0 && found.length === 0 && <p className="px-3 py-1 text-muted">No chat matches “{query.trim()}”.</p>}
          <div role="listbox" aria-label="Chats">
            {found.map((c) => {
              const isOpen = c.id === current?.id;
              return (
                <div key={c.id} className={`group flex items-center gap-0.5 pr-1 ${isOpen ? "bg-selected text-selected-ink" : "hover:bg-surface-2"}`}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={isOpen}
                    title={c.preview ? `${c.title}\n${c.preview}` : c.title}
                    onClick={() => show(c.id)}
                    className="flex min-h-6 min-w-0 flex-1 items-center gap-2 pl-3 text-left"
                  >
                    {pending[c.id] && <Loader2 size={14} className="shrink-0 animate-spin" aria-label="Answering" />}
                    <span className="min-w-0 flex-1 truncate">{c.title}</span>
                    <span className={`shrink-0 text-xs group-focus-within:hidden group-hover:hidden ${isOpen ? "" : "text-muted"}`}>{formatRelative(new Date(c.updated).toISOString())}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Rename ${c.title}`}
                    title="Rename"
                    className={rowButton}
                    onClick={() => {
                      leaveList();
                      setRenaming({ id: c.id, title: c.title });
                    }}
                  >
                    <Codicon name="edit" size={14} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${c.title}`}
                    title="Delete"
                    className={rowButton}
                    onClick={() => {
                      leaveList();
                      setDeleting({ id: c.id, title: c.title });
                    }}
                  >
                    <Codicon name="trash" size={14} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {renaming && (
        <PromptDialog
          title="Rename chat"
          label="Name"
          initial={renaming.title}
          confirmLabel="Rename"
          onClose={() => setRenaming(null)}
          onSubmit={(title) => {
            const id = renaming.id;
            setRenaming(null);
            void useChat
              .getState()
              .rename(id, title)
              .catch((err) => toast(err?.message ?? "Texo couldn't rename the chat.", "error"));
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete this chat?"
          message={
            <>
              <span className="text-text">{deleting.title}</span> and all its messages will be deleted from this project. This can't be undone.
              {pending[deleting.id] ? " Its answer in progress stops." : ""}
            </>
          }
          confirmLabel="Delete"
          danger
          onClose={() => setDeleting(null)}
          onConfirm={() => {
            const id = deleting.id;
            setDeleting(null);
            void useChat
              .getState()
              .remove(id)
              .then(() => toast("Chat deleted."))
              .catch((err) => toast(err?.message ?? "Texo couldn't delete the chat.", "error"));
          }}
        />
      )}
    </div>
  );
}
