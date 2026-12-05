import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Codicon,
  Copy,
  FileDown,
  FolderOpen,
  FolderSearch,
  Info,
  Pencil,
  Search,
  Trash2,
  X,
} from "./icons";
import { api, errorText, type ProjectSummary, type Template } from "../lib/api";
import { isMissing } from "../lib/openProject";
import { CATEGORIES, TEMPLATES } from "../lib/templates";
import { filterProjects, formatDate, formatRelative, sortProjects, type SortKey } from "../lib/projects";
import { useApp } from "../store";
import { Button, ConfirmDialog, Modal, PromptDialog } from "./Dialog";
import { ImportDialog, isArchivePath } from "./ImportDialog";
import { ContextMenu, Menu } from "./Menu";
import { fileManagerName, toast, trashName, useUi } from "../ui";
import { IconButton, noteClass } from "../workspace/views/ViewHeader";
import { AppMenu } from "./AppMenu";
import { EngineState, Sidebar, type StartAction } from "./Sidebar";

type DialogState =
  | { kind: "import"; file: string | null }
  | { kind: "export"; project: ProjectSummary }
  | { kind: "rename"; project: ProjectSummary }
  | { kind: "delete"; project: ProjectSummary }
  | null;

async function pickFolder(title: string): Promise<string | null> {
  const picked = await openDialog({ directory: true, multiple: false, title });
  return typeof picked === "string" ? picked : null;
}

/** Asks where to save the project's .zip, then writes it. */
async function exportZip(project: ProjectSummary, includePdf: boolean) {
  const dest = await saveDialog({
    title: "Export project as .zip",
    defaultPath: `${project.name}.zip`,
    filters: [{ name: "Zip archive", extensions: ["zip"] }],
  });
  if (!dest) return;
  try {
    await api.exportProject(project.path, dest, includePdf);
    toast(`Exported to ${dest.split(/[\\/]/).pop()}`);
  } catch (err) {
    toast(errorText(err), "error");
  }
}

export function Dashboard() {
  const app = useApp();
  const [dialog, setDialog] = useState<DialogState>(null);
  const openNewProject = useUi((s) => s.openNewProject);
  const [menu, setMenu] = useState<{ x: number; y: number; project: ProjectSummary } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const onContext = (e: React.MouseEvent, project: ProjectSummary) => {
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, project });
  };

  const visible = useMemo(
    () => sortProjects(filterProjects(app.projects, app.query), app.sortKey, app.sortDir),
    [app.projects, app.query, app.sortKey, app.sortDir],
  );

  // Pick up changes made outside the app (Explorer, other editors).
  useEffect(() => {
    const onFocus = () => void app.refresh().catch(() => {});
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [app.refresh]);

  const openFolder = async () => {
    const path = await pickFolder("Open a LaTeX project folder");
    if (path) await app.openFolder(path);
  };

  // Opening a single .tex file opens the folder it's in and compiles that file.
  const openTexFile = async () => {
    const picked = await openDialog({
      multiple: false,
      title: "Open a .tex file",
      filters: [{ name: "LaTeX document", extensions: ["tex"] }],
    });
    if (typeof picked === "string") await app.openFolder(picked);
  };

  // Drop a project folder (or a .tex file inside one) on the window to open
  // it, or a .zip / .tar.gz to import it.
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const pending = getCurrentWebview().onDragDropEvent((event) => {
      const p = event.payload;
      if (p.type === "over") setDragging(true);
      else if (p.type === "leave") setDragging(false);
      else if (p.type === "drop") {
        setDragging(false);
        const dropped = p.paths[0];
        if (!dropped) return;
        if (isArchivePath(dropped)) {
          setDialog({ kind: "import", file: dropped });
          return;
        }
        // A folder opens as a project; a .tex file opens its folder and
        // compiles that file. Anything else is explained by the backend.
        void useApp.getState().openFolder(dropped);
      }
    });
    return () => void pending.then((off) => off());
  }, []);

  // Keyboard: Ctrl+N new project, Ctrl+O open a folder, Ctrl+Shift+O import
  // an archive, Ctrl+F or / to search.
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (document.querySelector('[role="dialog"]')) return;
      const key = e.key.toLowerCase();
      if (e.ctrlKey && key === "n") {
        e.preventDefault();
        openNewProject();
      } else if (e.ctrlKey && e.shiftKey && key === "o") {
        e.preventDefault();
        setDialog({ kind: "import", file: null });
      } else if (e.ctrlKey && key === "o") {
        e.preventDefault();
        void openFolder();
      } else if ((e.ctrlKey && key === "f") || (key === "/" && !typing)) {
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
      } else if (key === "escape" && e.target === search.current) {
        app.setQuery("");
        search.current?.blur();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const actionsFor = (p: ProjectSummary): Parameters<typeof Menu>[0]["items"] =>
    isMissing(p)
      ? [
          {
            label: "Find folder…",
            hint: "Show Texo where the project is now",
            icon: <FolderSearch size={16} />,
            onSelect: () => app.open(p),
          },
          {
            label: "Remove from list",
            hint: "Doesn't delete any files",
            icon: <X size={16} />,
            onSelect: () => void app.forget(p),
          },
        ]
      : [
        { label: "Open", icon: <BookOpen size={16} />, onSelect: () => app.open(p) },
        { label: "Rename", icon: <Pencil size={16} />, onSelect: () => setDialog({ kind: "rename", project: p }) },
        { label: "Duplicate", icon: <Copy size={16} />, onSelect: () => void app.duplicate(p) },
        {
          label: `Show in ${fileManagerName}`,
          icon: <FolderOpen size={16} />,
          onSelect: () => void revealItemInDir(p.path),
        },
        {
          label: "Export as .zip…",
          icon: <FileDown size={16} />,
          // Ask about the PDF only when there is one to include.
          onSelect: () => (p.outputPdf ? setDialog({ kind: "export", project: p }) : void exportZip(p, false)),
        },
        "divider" as const,
        ...(p.external
          ? [
              {
                label: "Remove from list",
                hint: "Keeps the folder on disk",
                icon: <X size={16} />,
                onSelect: () => void app.forget(p),
              },
            ]
          : []),
        {
          label: `Move to ${trashName}`,
          icon: <Trash2 size={16} />,
          danger: true,
          onSelect: () => setDialog({ kind: "delete", project: p }),
        },
        ];

  const start: StartAction[] = [
    { label: "New project…", icon: "new-file", keys: "Ctrl+N", onSelect: () => openNewProject() },
    { label: "Open folder…", icon: "folder-opened", keys: "Ctrl+O", onSelect: () => void openFolder() },
    {
      label: "Open .tex file…",
      icon: "file-code",
      hint: "Opens the folder it's in and compiles that file",
      onSelect: () => void openTexFile(),
    },
    {
      label: "Import .zip or .tar.gz…",
      icon: "file-zip",
      keys: "Ctrl+Shift+O",
      hint: "Bring a project from another editor",
      onSelect: () => setDialog({ kind: "import", file: null }),
    },
  ];

  return (
    <div className="flex h-full flex-col">
      <header className="flex h-[35px] shrink-0 items-center gap-2 border-b border-border bg-surface px-2">
        <div className="flex flex-1 items-center">
          <span className="px-1.5 font-[Cambria,Georgia,serif] text-sm font-semibold text-strong">Texo</span>
        </div>
        <div className="relative w-[min(460px,40vw)]">
          <Search size={14} className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted" />
          <input
            ref={search}
            value={app.query}
            onChange={(e) => app.setQuery(e.target.value)}
            placeholder="Search projects (Ctrl+F)"
            aria-label="Search projects"
            className="h-6 w-full rounded-[5px] border border-border-strong bg-surface pr-2 pl-7 text-[13px]"
          />
        </div>
        <div className="flex flex-1 justify-end">
          <AppMenu />
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <Sidebar start={start} />

        <main className="relative flex min-w-0 flex-1 flex-col bg-bg">
          {dragging && (
            <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center border border-accent bg-bg/90">
              Drop a project folder to open it, or a .zip to import it
            </div>
          )}
          <div className="flex h-[35px] shrink-0 items-center gap-0.5 pr-2 pl-5">
            <h1 className="min-w-0 flex-1 truncate text-[13px] text-strong">Projects</h1>
            {app.projects.length > 0 && (
              <>
                <IconButton label="List" icon="list-unordered" pressed={app.viewMode === "list"} onClick={() => app.setViewMode("list")} />
                <IconButton label="First pages" icon="layout" pressed={app.viewMode === "grid"} onClick={() => app.setViewMode("grid")} />
              </>
            )}
          </div>

          {app.notice && (
            <Message role="status" icon={<Info size={14} className="text-info" />} onDismiss={app.dismissNotice}>
              {app.notice}
            </Message>
          )}
          {app.error && (
            <Message role="alert" icon={<AlertCircle size={14} className="text-danger" />} onDismiss={app.dismissError}>
              {app.error}
            </Message>
          )}

          <section className="min-h-0 flex-1 overflow-auto pb-5">
            {app.loading ? (
              <p className={noteClass}>Loading projects…</p>
            ) : app.projects.length === 0 ? (
              <EmptyState
                onPick={(template) => openNewProject(template)}
                onOpen={() => void openFolder()}
                onImport={() => setDialog({ kind: "import", file: null })}
              />
            ) : visible.length === 0 ? (
              <p className={noteClass}>No projects match “{app.query}”.</p>
            ) : app.viewMode === "list" ? (
              <ProjectTable projects={visible} actionsFor={actionsFor} onContext={onContext} />
            ) : (
              <ProjectGrid projects={visible} actionsFor={actionsFor} onContext={onContext} />
            )}
          </section>
        </main>
      </div>

      <footer className="flex h-[22px] shrink-0 items-center gap-1 overflow-hidden border-t border-border bg-surface px-3 text-xs whitespace-nowrap text-muted">
        <EngineState />
        <span className="flex-1" />
        <span>{app.projects.length === 1 ? "1 project" : `${app.projects.length} projects`}</span>
      </footer>

      {menu && <ContextMenu x={menu.x} y={menu.y} items={actionsFor(menu.project)} onClose={closeMenu} />}
      {dialog?.kind === "import" && <ImportDialog file={dialog.file} onClose={() => setDialog(null)} />}
      {dialog?.kind === "export" && (
        <ExportDialog project={dialog.project} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "rename" && (
        <PromptDialog
          title="Rename project"
          label="Project name"
          initial={dialog.project.name}
          confirmLabel="Rename"
          onClose={() => setDialog(null)}
          onSubmit={(name) => {
            setDialog(null);
            void app.rename(dialog.project, name);
          }}
        />
      )}
      {dialog?.kind === "delete" && (
        <ConfirmDialog
          title={`Move project to the ${trashName}?`}
          message={
            <>
              <strong className="font-semibold text-strong">{dialog.project.name}</strong> and all its files will be moved to the{" "}
              {trashName}. You can restore them from there.
            </>
          }
          confirmLabel={`Move to ${trashName}`}
          danger
          onClose={() => setDialog(null)}
          onConfirm={() => {
            setDialog(null);
            void app.remove(dialog.project);
          }}
        />
      )}
    </div>
  );
}

/** One line of news above the list, until it is dismissed. */
function Message({ role, icon, onDismiss, children }: { role: "status" | "alert"; icon: ReactNode; onDismiss: () => void; children: ReactNode }) {
  return (
    <div role={role} className="flex shrink-0 items-start gap-2 border-y border-border py-1.5 pr-2 pl-5">
      <span className="mt-0.5">{icon}</span>
      <span className="min-w-0 flex-1 break-words">{children}</span>
      <IconButton label="Dismiss" icon="close" onClick={onDismiss} className="-my-0.5" />
    </div>
  );
}

type Actions = (p: ProjectSummary) => Parameters<typeof Menu>[0]["items"];

function RowMenu({ project, actionsFor }: { project: ProjectSummary; actionsFor: Actions }) {
  return (
    <Menu
      trigger={({ open, toggle }) => (
        <IconButton label={`Actions for ${project.name}`} title="Actions" icon="ellipsis" onClick={toggle} className={open ? "text-text" : ""} />
      )}
      items={actionsFor(project)}
    />
  );
}

function SortHeader({ label, sortKey, className = "" }: { label: string; sortKey: SortKey; className?: string }) {
  const { sortKey: active, sortDir, setSort } = useApp();
  const Arrow = sortDir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th className={`font-normal ${className}`} aria-sort={active === sortKey ? (sortDir === "asc" ? "ascending" : "descending") : undefined}>
      <button
        type="button"
        onClick={() => setSort(sortKey)}
        className={`inline-flex h-[22px] items-center gap-1 hover:text-text ${active === sortKey ? "text-text" : ""}`}
      >
        {label}
        {active === sortKey && <Arrow size={12} />}
      </button>
    </th>
  );
}

type OnContext = (e: React.MouseEvent, project: ProjectSummary) => void;

/** The folder the project's own folder is in. */
function parentFolder(path: string): string {
  const parent = path.replace(/[\\/]+$/, "").replace(/[\\/][^\\/]*$/, "");
  // A drive or the root keeps its slash: "C:\", "/".
  return /^(\w:)?$/.test(parent) ? path.slice(0, parent.length + 1) : parent;
}

function ProjectTable({
  projects,
  actionsFor,
  onContext,
}: {
  projects: ProjectSummary[];
  actionsFor: Actions;
  onContext: OnContext;
}) {
  const open = useApp((s) => s.open);
  // What gives way first on a narrow window: the file count and the date made, then the folder.
  const extra = "@max-2xl:hidden";
  return (
    <div className="@container">
      <table className="w-full table-fixed border-collapse text-[13px]">
        <thead className="sticky top-0 z-10 bg-bg text-left text-muted">
          <tr>
            <SortHeader label="Name" sortKey="name" className="pl-5" />
            <th className="font-normal @max-md:hidden">Folder</th>
            <th className={`w-16 font-normal ${extra}`}>Files</th>
            <SortHeader label="Last edited" sortKey="lastEdited" className="w-28" />
            <SortHeader label="Created" sortKey="createdAt" className={`w-28 ${extra}`} />
            <th className="w-9" />
          </tr>
        </thead>
        <tbody>
          {projects.map((p) => {
            const missing = isMissing(p);
            const folder = parentFolder(p.path);
            return (
              <tr
                key={p.id + p.path}
                // The whole row opens it; the name is the button, for the keyboard.
                onClick={() => open(p)}
                onContextMenu={(e) => onContext(e, p)}
                className="h-[22px] cursor-pointer hover:bg-surface-2"
              >
                <td className="pr-4 pl-5">
                  <button type="button" title={p.path} className={`flex h-[22px] w-full min-w-0 items-center gap-1.5 text-left ${missing ? "text-muted" : "text-text"}`}>
                    <Codicon name={missing ? "warning" : "folder"} className={missing ? "text-warning" : "text-muted"} />
                    <span className="truncate">{p.name}</span>
                  </button>
                </td>
                <td className="truncate pr-4 text-muted @max-md:hidden" title={p.path}>
                  {missing ? `Not found: ${p.path}` : folder}
                </td>
                <td className={`text-muted tabular-nums ${extra}`}>{missing ? "" : p.fileCount}</td>
                <td className="text-muted" title={missing ? undefined : new Date(p.lastEdited).toLocaleString()}>
                  {missing ? "" : formatRelative(p.lastEdited)}
                </td>
                <td className={`text-muted ${extra}`}>{missing ? "" : formatDate(p.createdAt)}</td>
                <td className="pr-2">
                  <RowMenu project={p} actionsFor={actionsFor} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Each project by its first page, as compiled last. */
function ProjectGrid({
  projects,
  actionsFor,
  onContext,
}: {
  projects: ProjectSummary[];
  actionsFor: Actions;
  onContext: OnContext;
}) {
  const open = useApp((s) => s.open);
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-x-4 gap-y-3 px-5 pt-1">
      {projects.map((p) => (
        <li key={p.id + p.path} onContextMenu={(e) => onContext(e, p)} className="min-w-0">
          <button
            type="button"
            onClick={() => open(p)}
            aria-label={`Open ${p.name}`}
            className="flex aspect-[1/1.3] w-full items-center justify-center overflow-hidden rounded-sm border border-border-strong bg-surface hover:border-muted"
          >
            {p.thumbnail ? (
              <img src={p.thumbnail} alt="" className="size-full bg-white object-cover object-top" />
            ) : (
              // Until the project's first successful compile.
              <span className="flex flex-col items-center gap-1.5 text-xs text-muted">
                <Codicon name={isMissing(p) ? "warning" : "file-text"} size={20} className={isMissing(p) ? "text-warning" : ""} />
                {isMissing(p) ? "Not found" : "Not compiled yet"}
              </span>
            )}
          </button>
          <div className="mt-1 flex items-start">
            <div className="min-w-0 flex-1">
              <div className="truncate" title={p.path}>{p.name}</div>
              <div className="truncate text-xs text-muted">{isMissing(p) ? "Folder not found" : formatRelative(p.lastEdited)}</div>
            </div>
            <RowMenu project={p} actionsFor={actionsFor} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Asks whether the compiled PDF goes into the exported .zip. */
function ExportDialog({ project, onClose }: { project: ProjectSummary; onClose: () => void }) {
  const [includePdf, setIncludePdf] = useState(false);
  return (
    <Modal title="Export as .zip" onClose={onClose}>
      <p className="text-[13px] leading-[1.45]">
        The .zip holds the sources of <strong className="font-semibold text-strong">{project.name}</strong>, without build files.
      </p>
      <label className="mt-3 flex items-center gap-2 text-[13px]">
        <input type="checkbox" checked={includePdf} onChange={(e) => setIncludePdf(e.target.checked)} />
        Include the compiled PDF ({project.outputPdf})
      </label>
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          autoFocus
          variant="primary"
          onClick={() => {
            onClose();
            void exportZip(project, includePdf);
          }}
        >
          Export…
        </Button>
      </div>
    </Modal>
  );
}

/** With no projects yet: the templates to start from, and the ways to bring one in. */
function EmptyState({
  onPick,
  onOpen,
  onImport,
}: {
  onPick: (template: Template) => void;
  onOpen: () => void;
  onImport: () => void;
}) {
  const link = "text-accent hover:underline";
  return (
    <div className="max-w-3xl px-5 pt-1">
      <p>
        No projects yet. Start from a template below,{" "}
        <button type="button" onClick={onOpen} className={link}>
          open a folder
        </button>{" "}
        that has your LaTeX files, or{" "}
        <button type="button" onClick={onImport} className={link}>
          import a .zip
        </button>{" "}
        from another editor.
      </p>
      {CATEGORIES.map((category) => (
        <section key={category} className="mt-3">
          <h2 className="flex h-[22px] items-center font-semibold text-strong">{category}</h2>
          <ul>
            {TEMPLATES.filter((t) => t.category === category).map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => onPick(t.id)} className="-mx-2 flex min-h-[22px] w-[calc(100%+1rem)] gap-3 px-2 py-0.5 text-left hover:bg-surface-2">
                  <span className="w-36 shrink-0 text-accent">{t.title}</span>
                  <span className="min-w-0 text-muted">{t.description}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
