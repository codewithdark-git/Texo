// History: every saved version of the project, grouped by day, with the
// versions one task made folded into one row. Opening a version lists its
// files; a file opens a diff. Restoring and undoing always make a new
// version, so nothing in history is ever lost.

import { useEffect, useState, type ReactNode } from "react";
import { Check, Codicon, History as HistoryIcon, Loader2, Power, TriangleAlert } from "../components/icons";
import { Button, ConfirmDialog, Modal, PromptDialog } from "../components/Dialog";
import { Menu, type MenuItem } from "../components/Menu";
import { historyStatusText as statusText, type HistoryAuthorFilter, type HistoryEntry } from "../lib/historyApi";
import { HistoryDiffDialog } from "./HistoryDiffDialog";
import { useWorkspace } from "../workspace/store";
import { IconButton, SectionHeader, ViewHeader, noteClass, rowClass } from "../workspace/views/ViewHeader";
import { baseName, canUndoRun, entryTitle, groupTimeline, reasonText, timeText, undoOutcome, type RunGroup, type UndoOutcome } from "./historyLogic";
import { useHistory } from "./historyStore";

type Ask =
  | { type: "restoreAll"; entry: HistoryEntry }
  | { type: "undo"; group: RunGroup }
  | { type: "label"; entry: HistoryEntry }
  | { type: "off" };

const AUTHORS: [HistoryAuthorFilter, string][] = [
  ["all", "Everyone's versions"],
  ["you", "Only yours"],
  ["ai", "Only Texo's"],
];

/** What the list is narrowed to, in words, or null when it shows everything. */
export function filterText(author: HistoryAuthorFilter, path: string | null): string | null {
  const who = author === "ai" ? "by Texo" : author === "you" ? "by you" : null;
  if (!path && !who) return null;
  return `Versions${path ? ` of ${baseName(path)}` : ""}${who ? ` ${who}` : ""}`;
}

/** A link-like action under an open version. */
function RowAction({ children, disabled, onClick }: { children: ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="rounded-sm text-accent enabled:hover:underline disabled:opacity-50">
      {children}
    </button>
  );
}

export function HistoryPanel() {
  const { project, status, entries, more, author, path, loading, error, busy } = useHistory();
  const activeFile = useWorkspace((s) => s.active);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [closedDays, setClosedDays] = useState<Record<string, boolean>>({});
  const [ask, setAsk] = useState<Ask | null>(null);
  const [undone, setUndone] = useState<UndoOutcome | null>(null);
  const [diff, setDiff] = useState<{ entry: HistoryEntry; file: string } | null>(null);
  const count = status?.count ?? 0;

  // Reload when the panel opens and whenever a new version appears.
  useEffect(() => {
    if (project) void useHistory.getState().load();
  }, [project, count]);

  const days = groupTimeline(entries);
  const toggle = (key: string) => setOpen((o) => ({ ...o, [key]: !o[key] }));
  const st = useHistory.getState();

  const filtered = filterText(author, path);
  const tick = (on: boolean) => (on ? <Check /> : <span className="inline-block w-4" />);
  const filterItems: (MenuItem | "divider")[] = [
    ...AUTHORS.map(([value, label]) => ({ label, icon: tick(author === value), onSelect: () => st.setAuthor(value) })),
    "divider",
    { label: "All files", icon: tick(!path), onSelect: () => st.setPath(null) },
    ...(activeFile ? [{ label: `Only ${baseName(activeFile)}`, icon: tick(path === activeFile), onSelect: () => st.setPath(activeFile) }] : []),
  ];

  const row = (entry: HistoryEntry, nested = false) => (
    <EntryRow
      key={entry.id}
      entry={entry}
      nested={nested}
      open={!!open[entry.id]}
      onToggle={() => toggle(entry.id)}
      onFile={(file) => setDiff({ entry, file })}
      onRestoreAll={() => setAsk({ type: "restoreAll", entry })}
      onLabel={() => setAsk({ type: "label", entry })}
      busy={busy}
    />
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col text-[13px]">
      <ViewHeader
        title="History"
        actions={
          <>
            <Menu
              trigger={({ open, toggle }) => <IconButton label="Filter versions" icon="filter" pressed={filtered !== null} aria-expanded={open} aria-haspopup="menu" onClick={toggle} />}
              items={filterItems}
            />
            <IconButton label="Save a version now" icon="save" disabled={!status?.active} onClick={() => void st.snapshot()} />
            <Menu
              trigger={({ open, toggle }) => <IconButton label="More history actions" icon="ellipsis" aria-expanded={open} aria-haspopup="menu" onClick={toggle} />}
              items={[
                status?.enabled
                  ? { label: "Turn history off for this project", icon: <Power size={15} />, onSelect: () => setAsk({ type: "off" }) }
                  : { label: "Turn history on for this project", icon: <Power size={15} />, onSelect: () => void st.setEnabled(true) },
              ]}
            />
          </>
        }
      />
      {filtered && (
        <p className="flex items-center gap-2 pr-2 pb-1.5 pl-5 text-xs text-muted">
          <span className="min-w-0 truncate" title={path ?? undefined}>
            {filtered}
          </span>
          <button
            type="button"
            className="shrink-0 text-accent hover:underline"
            onClick={() => {
              st.setAuthor("all");
              st.setPath(null);
            }}
          >
            Show all
          </button>
        </p>
      )}

      <Banners onTurnOn={() => void st.setEnabled(true)} />

      <div className="min-h-0 flex-1 overflow-y-auto pb-[22px]">
        {error && (
          <p role="alert" className="px-5 py-1.5 text-danger">
            {error}
          </p>
        )}
        {!error && entries.length === 0 && (
          <div className={noteClass}>
            {loading ? (
              <span className="flex items-center gap-1.5">
                <Loader2 size={14} className="animate-spin" /> Loading history…
              </span>
            ) : status?.active ? (
              filtered ? (
                "No saved versions match."
              ) : (
                "No versions yet. Texo saves one shortly after you edit, before each compile and before each background task."
              )
            ) : null}
          </div>
        )}
        {days.map((day) => {
          const shown = !closedDays[day.key];
          return (
            <section key={day.key} aria-label={day.label}>
              <SectionHeader
                title={day.label}
                open={shown}
                onToggle={() => setClosedDays((c) => ({ ...c, [day.key]: shown }))}
                className="sticky top-0 z-10 bg-surface"
              />
              {shown && (
                <ul>
                  {day.items.map((item) =>
                    item.type === "entry" ? (
                      row(item.entry)
                    ) : (
                      <li key={`run-${item.runId}-${item.entries[0].id}`}>
                        <button
                          type="button"
                          onClick={() => toggle(`run-${item.runId}`)}
                          aria-expanded={!!open[`run-${item.runId}`]}
                          title={[item.agent, item.model, item.steps ? `${item.steps} ${item.steps === 1 ? "step" : "steps"}` : null].filter(Boolean).join(", ")}
                          className={`gap-1 pr-3 pl-1 ${rowClass}`}
                        >
                          <Codicon name={open[`run-${item.runId}`] ? "chevron-down" : "chevron-right"} className="text-muted" />
                          <Codicon name="circle-filled" size={14} className="text-muted" />
                          <span className="truncate pl-0.5">{item.agent}</span>
                          <span className="shrink-0 pl-1 text-xs text-muted">
                            {item.entries.length} {item.entries.length === 1 ? "change" : "changes"}
                          </span>
                          <span className="ml-auto shrink-0 pl-2 text-xs text-muted tabular-nums">{timeText(item.entries[item.entries.length - 1].time)}</span>
                        </button>
                        {open[`run-${item.runId}`] && (
                          <>
                            <ul>{item.entries.map((e) => row(e, true))}</ul>
                            {canUndoRun(item, entries) && (
                              <p className="flex h-[22px] items-center pl-[42px] text-xs">
                                <RowAction disabled={busy} onClick={() => setAsk({ type: "undo", group: item })}>
                                  Undo all of this
                                </RowAction>
                              </p>
                            )}
                          </>
                        )}
                      </li>
                    ),
                  )}
                </ul>
              )}
            </section>
          );
        })}
        {more && (
          <div className="px-5 py-2">
            <Button className="w-full justify-center" disabled={loading} onClick={() => void st.loadMore()}>
              {loading ? <Loader2 size={14} className="animate-spin" /> : null} Show older versions
            </Button>
          </div>
        )}
      </div>

      {diff && <HistoryDiffDialog entry={diff.entry} file={diff.file} onClose={() => setDiff(null)} />}
      {ask?.type === "restoreAll" && (
        <ConfirmDialog
          title="Restore the project to this version?"
          message={
            <>
              Every file goes back to how it was on {new Date(ask.entry.time * 1000).toLocaleString()}. Files added since then are removed from the
              folder. Your current files are saved in history first, so you can come back to them.
            </>
          }
          confirmLabel="Restore project"
          danger
          onClose={() => setAsk(null)}
          onConfirm={() => {
            const id = ask.entry.id;
            setAsk(null);
            void st.restoreAll(id);
          }}
        />
      )}
      {ask?.type === "undo" && (
        <ConfirmDialog
          title="Undo this task's changes?"
          message={
            <>
              Texo takes back the changes made by {ask.group.agent}. Files you changed yourself afterwards are left as they are. This is saved as a
              new version, so it can be undone too.
            </>
          }
          confirmLabel="Undo changes"
          onClose={() => setAsk(null)}
          onConfirm={() => {
            const id = ask.group.runId;
            setAsk(null);
            void st.undoRun(id).then((r) => {
              const outcome = r && undoOutcome(r);
              if (outcome && outcome.tone === "partial") setUndone(outcome);
            });
          }}
        />
      )}
      {undone && <UndoResultDialog outcome={undone} onClose={() => setUndone(null)} />}
      {ask?.type === "label" && (
        <PromptDialog
          title="Add a label"
          label="Name this version, e.g. “Submitted to NeurIPS”"
          confirmLabel="Add label"
          onClose={() => setAsk(null)}
          onSubmit={(name) => {
            const id = ask.entry.id;
            setAsk(null);
            void st.label(id, name);
          }}
        />
      )}
      {ask?.type === "off" && (
        <ConfirmDialog
          title="Turn history off?"
          message="Texo stops saving versions of this project, so the changes a background task makes can't be undone from History. The versions saved so far are kept and come back when you turn it on again."
          confirmLabel="Turn off"
          danger
          onClose={() => setAsk(null)}
          onConfirm={() => {
            setAsk(null);
            void st.setEnabled(false);
          }}
        />
      )}
    </div>
  );
}

/** After a partial undo: which files were left alone (you edited them later) and which couldn't be written. */
function UndoResultDialog({ outcome, onClose }: { outcome: UndoOutcome; onClose: () => void }) {
  const list = (files: string[]) => (
    <ul className="mt-1 max-h-40 overflow-y-auto rounded-sm border border-border px-2 py-1">
      {files.map((f) => (
        <li key={f} className="truncate font-mono text-xs" title={f}>
          {f}
        </li>
      ))}
    </ul>
  );
  return (
    <Modal title="Some changes weren't undone" onClose={onClose}>
      <p className="text-sm leading-relaxed">{outcome.text}</p>
      {outcome.conflicts.length > 0 && (
        <div className="mt-3 text-sm">
          <p className="flex items-center gap-1.5 font-medium">
            <TriangleAlert size={14} className="text-warning" /> Left as they are (you edited them afterwards)
          </p>
          {list(outcome.conflicts)}
          <p className="mt-1 text-xs text-muted">To take back Texo's part in these, open its version in History, compare it with now, and restore or edit each file.</p>
        </div>
      )}
      {outcome.failed.length > 0 && (
        <div className="mt-3 text-sm">
          <p className="font-medium text-danger">Left as they are (open in another app, read-only, or too big for history)</p>
          {list(outcome.failed)}
        </div>
      )}
      <div className="mt-4 flex justify-end">
        <Button variant="primary" autoFocus onClick={onClose}>
          OK
        </Button>
      </div>
    </Modal>
  );
}

function Banners({ onTurnOn }: { onTurnOn: () => void }) {
  const status = useHistory((s) => s.status);
  const answer = useHistory((s) => s.answerGitExclude);
  if (!status) return null;
  const note = "border-b border-border px-5 pt-1 pb-2.5 leading-relaxed";
  return (
    <>
      {status.readOnly ? (
        <p role="status" className={`${note} flex gap-2`}>
          <TriangleAlert className="mt-0.5 text-warning" />
          <span>This folder can't be written to, so Texo can't keep its history. Move the project to a folder you can edit to turn it on.</span>
        </p>
      ) : !status.enabled ? (
        <div role="status" className={note}>
          History is off for this project, so the changes a background task makes can't be undone from here.
          <div className="mt-2">
            <Button onClick={onTurnOn}>Turn history on</Button>
          </div>
        </div>
      ) : status.error ? (
        <p role="alert" className={`${note} text-danger`}>
          {status.error}
        </p>
      ) : null}
      {status.offerGitExclude && status.active && (
        <div role="status" className={note}>
          This project is also a git repository. Texo keeps its own history in the <code className="font-mono text-xs">.texo</code> folder; should git
          ignore that folder? (Texo adds it to <code className="font-mono text-xs">.git/info/exclude</code>, which isn't shared.)
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => void answer(true)}>
              Ignore .texo in git
            </Button>
            <Button onClick={() => void answer(false)}>No thanks</Button>
          </div>
        </div>
      )}
    </>
  );
}

const CHANGE = {
  added: { letter: "A", tone: "text-success" },
  deleted: { letter: "D", tone: "text-danger" },
  modified: { letter: "M", tone: "text-warning" },
};

function EntryRow({
  entry,
  nested,
  open,
  onToggle,
  onFile,
  onRestoreAll,
  onLabel,
  busy,
}: {
  entry: HistoryEntry;
  /** One of the versions of a task, under its row. */
  nested: boolean;
  open: boolean;
  onToggle: () => void;
  onFile: (file: string) => void;
  onRestoreAll: () => void;
  onLabel: () => void;
  busy: boolean;
}) {
  const changes = useHistory((s) => s.changes[entry.id]);
  useEffect(() => {
    if (open) void useHistory.getState().loadChanges(entry.id);
  }, [open, entry.id]);
  const byTexo = entry.author === "ai";
  const pad = nested ? 23 : 4;
  const inside = { paddingLeft: pad + 38 };
  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        title={[entryTitle(entry), reasonText(entry.reason), new Date(entry.time * 1000).toLocaleString()].filter(Boolean).join("\n")}
        style={{ paddingLeft: pad }}
        className={`gap-1 pr-3 ${rowClass}`}
      >
        <Codicon name={open ? "chevron-down" : "chevron-right"} className="text-muted" />
        <Codicon name={byTexo ? "circle-filled" : "circle-outline"} size={14} className="text-muted" aria-label={byTexo ? "By Texo" : "By you"} />
        <span className="truncate pl-0.5">{entryTitle(entry)}</span>
        {entry.labels.map((l) => (
          <span key={l.name} title={l.auto ? `${l.name} (added by Texo)` : l.name} className="flex min-w-6 shrink-[4] items-center gap-1 pl-1 text-xs text-muted">
            <Codicon name="tag" size={12} />
            <span className="truncate">{l.name}</span>
          </span>
        ))}
        <span className="ml-auto shrink-0 pl-2 text-xs text-muted tabular-nums">{timeText(entry.time)}</span>
      </button>
      {open && (
        <div className="pb-1">
          {changes === undefined || changes === "loading" ? (
            <p style={inside} className="flex h-[22px] items-center gap-1.5 text-xs text-muted">
              <Loader2 size={12} className="animate-spin" /> Loading files…
            </p>
          ) : "error" in changes ? (
            <p style={inside} className="py-0.5 pr-3 text-xs text-danger">
              {changes.error}
            </p>
          ) : changes.length === 0 ? (
            <p style={inside} className="py-0.5 pr-3 text-xs text-muted">
              No files changed in this version.
            </p>
          ) : (
            <ul>
              {changes.map((c) => {
                const { letter, tone } = CHANGE[c.status === "added" || c.status === "deleted" ? c.status : "modified"];
                return (
                  <li key={c.file}>
                    <button
                      type="button"
                      onClick={() => onFile(c.file)}
                      title={c.binary ? `${c.file}\nA binary file: it can be restored, but not compared` : `${c.file}\nShow the changes`}
                      style={inside}
                      className={`gap-2 pr-3 ${rowClass}`}
                    >
                      <span className="min-w-0 flex-1 truncate">{c.file}</span>
                      {!c.binary && (
                        <span className="shrink-0 text-xs text-muted tabular-nums">
                          +{c.additions} −{c.deletions}
                        </span>
                      )}
                      <span className={`w-3 shrink-0 text-center text-xs ${tone}`} aria-label={c.status}>
                        {letter}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <p style={inside} className="flex flex-wrap gap-x-4 pt-0.5 pr-3 text-xs">
            <RowAction disabled={busy} onClick={onRestoreAll}>
              Restore project to here
            </RowAction>
            <RowAction onClick={onLabel}>Add label</RowAction>
          </p>
        </div>
      )}
    </li>
  );
}

/** "History on · 42 versions" in the status bar; a click opens History. */
export function HistoryStatusItem({ onOpen }: { onOpen: () => void }) {
  const status = useHistory((s) => s.status);
  const text = useHistory((s) => (s.status ? statusText(s.status) : ""));
  if (!status) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      title={status.offerGitExclude ? "Texo has a question about this project's git repository. Click to open History." : "Every saved version of this project. Click to open History."}
      className={`flex shrink-0 items-center gap-1 px-1 hover:bg-surface-2 hover:text-text ${status.active ? "" : "text-warning"}`}
    >
      <HistoryIcon size={14} /> {text}
      {status.offerGitExclude && status.active && <span aria-label="A question is waiting" className="size-1.5 rounded-full bg-accent" />}
    </button>
  );
}
