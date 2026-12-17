import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Glyph,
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
import { filterProjects, formatDate, formatRelative, lastWorkedOn, sortProjects, type SortKey } from "../lib/projects";
import { wantPaperPage } from "../ai/paper/openPaper";
import { useApp } from "../store";
import { Button, ConfirmDialog, Modal, PromptDialog } from "./Dialog";
import { ImportDialog, isArchivePath } from "./ImportDialog";
import { ContextMenu, Menu } from "./Menu";
import { fileManagerName, toast, trashName, useUi } from "../ui";
import { IconButton, noteClass } from "../workspace/views/ViewHeader";
import { AppMenu } from "./AppMenu";
import { EngineState, Sidebar, Wordmark, type StartAction } from "./Sidebar";
import { CONTROLS_ROOM, DRAG } from "./WindowBar";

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
    {
      label: "Write a paper…",
      icon: "edit",
      hint: "From your idea and results to a first draft, in a new project",
      onSelect: () => {
        wantPaperPage(true);
        openNewProject();
      },
    },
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
      <header {...DRAG} style={CONTROLS_ROOM} className="flex h-[46px] shrink-0 items-center gap-2 bg-top px-4 text-top-ink">
        <div {...DRAG} className="flex flex-1 items-center text-[21px] leading-7">
          <span className="pointer-events-none">
            <Wordmark />
          </span>
        </div>
        <div className="relative w-[min(440px,40vw)]">
          <Search size={15} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-top-dim" />
          <input
            ref={search}
            value={app.query}
            onChange={(e) => app.setQuery(e.target.value)}
            placeholder="Search projects (Ctrl+F)"
            aria-label="Search projects"
            className="h-[30px] w-full rounded-lg bg-top-field pr-2 pl-8 text-sm text-top-ink placeholder:text-top-dim! hover:bg-top-hover"
          />
        </div>
        <div {...DRAG} className="flex flex-1 justify-end">
          <AppMenu />
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <Sidebar start={start} />

        <main className="texo-sheet relative mr-[var(--gap)] flex min-w-0 flex-1 flex-col overflow-hidden">
          {dragging && (
            <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center border border-accent bg-bg/90">
              Drop a project folder to open it, or a .zip to import it
            </div>
          )}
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

          <section className="@container min-h-0 flex-1 overflow-auto px-10 pt-8 pb-10 @max-2xl:px-5 @max-2xl:pt-5">
            {app.loading ? (
              <p className={noteClass}>Loading projects…</p>
            ) : app.projects.length === 0 ? (
              <EmptyState
                onPick={(template) => openNewProject(template)}
                onOpen={() => void openFolder()}
                onImport={() => setDialog({ kind: "import", file: null })}
              />
            ) : (
              <>
                {!app.query.trim() && <PickUp projects={app.projects} />}
                <div className="flex h-9 items-center gap-0.5">
                  <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-strong">{app.query.trim() ? `Projects matching “${app.query.trim()}”` : "All projects"}</h2>
                  <IconButton label="List" icon="list-unordered" pressed={app.viewMode === "list"} onClick={() => app.setViewMode("list")} />
                  <IconButton label="First pages" icon="layout" pressed={app.viewMode === "grid"} onClick={() => app.setViewMode("grid")} />
                </div>
                {visible.length === 0 ? (
                  <p className="py-1.5 text-sm text-muted">No projects match “{app.query}”.</p>
                ) : app.viewMode === "list" ? (
                  <ProjectTable projects={visible} actionsFor={actionsFor} onContext={onContext} />
                ) : (
                  <ProjectGrid projects={visible} actionsFor={actionsFor} onContext={onContext} />
                )}
              </>
            )}
          </section>
        </main>
      </div>

      <footer className="flex h-7 shrink-0 items-center gap-1 overflow-hidden px-4 text-xs whitespace-nowrap text-muted">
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

/** A project's first page, as compiled last, on a sheet of paper. */
function FirstPage({ project, className = "" }: { project: ProjectSummary; className?: string }) {
  return (
    <span
      className={`flex items-start justify-center overflow-hidden rounded-[3px] shadow-[0_1px_2px_#0003,0_8px_22px_#00000029] transition-[transform,box-shadow] duration-[var(--dur-3)] ease-standard group-hover:-translate-y-1 group-hover:shadow-[0_2px_4px_#0003,0_16px_32px_#0000003d] ${project.thumbnail ? "bg-white" : "items-center border border-border-strong bg-raised"} ${className}`}
    >
      {project.thumbnail ? (
        <img src={project.thumbnail} alt="" className="size-full object-cover object-top" />
      ) : (
        // Until the project's first successful compile.
        <span className="flex flex-col items-center gap-1.5 self-center text-xs text-muted">
          <Glyph name={isMissing(project) ? "warning" : "file-text"} size={22} className={isMissing(project) ? "text-warning" : ""} />
          {isMissing(project) ? "Not found" : project.lastCompiled ? "No preview yet" : "Not compiled yet"}
        </span>
      )}
    </span>
  );
}

/** The paper you compiled last, with its first page. Only that one: the list below has the rest. */
function PickUp({ projects }: { projects: ProjectSummary[] }) {
  const open = useApp((s) => s.open);
  const last = lastWorkedOn(projects.filter((p) => !isMissing(p)));
  if (!last) return null;
  return (
    <section aria-labelledby="pick-up" className="texo-slide-in-up mb-9">
      <h1 id="pick-up" className="mb-5 text-3xl font-semibold text-strong">
        Pick up where you left off
      </h1>
      <div className="group flex min-w-0 items-end gap-7">
        <button type="button" tabIndex={-1} aria-hidden="true" onClick={() => void open(last)} className="shrink-0">
          <FirstPage project={last} className="h-[264px] w-[204px]" />
        </button>
        <div className="min-w-0 max-w-[420px] pb-1">
          <p className="text-2xl font-semibold break-words text-strong">{last.name}</p>
          <p className="mt-1.5 text-sm text-muted">
            {last.lastCompiled ? `Compiled ${formatRelative(last.lastCompiled)}` : `Edited ${formatRelative(last.lastEdited)}`}
          </p>
          <Button variant="primary" className="mt-4" onClick={() => void open(last)}>
            Continue writing
          </Button>
        </div>
      </div>
    </section>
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
        className={`inline-flex h-7 items-center gap-1 hover:text-text ${active === sortKey ? "text-text" : ""}`}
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
    <div>
      <table className="w-full table-fixed border-collapse text-sm">
        <thead className="text-left text-muted">
          <tr>
            <SortHeader label="Name" sortKey="name" className="pl-2" />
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
                className="group h-9 cursor-pointer [&>td]:border-t [&>td]:border-border [&>td]:hover:bg-surface-2 [&>td:first-child]:rounded-l-md [&>td:last-child]:rounded-r-md"
              >
                <td className="pr-4 pl-2">
                  <button type="button" title={p.path} className={`flex h-7 w-full min-w-0 items-center gap-1.5 text-left ${missing ? "text-muted" : "text-text"}`}>
                    <Glyph name={missing ? "warning" : "folder"} className={missing ? "text-warning" : "text-muted"} />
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
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-x-7 gap-y-7 pt-3">
      {projects.map((p) => (
        <li key={p.id + p.path} onContextMenu={(e) => onContext(e, p)} className="group min-w-0">
          <button
            type="button"
            onClick={() => open(p)}
            aria-label={`Open ${p.name}`}
            className="block w-full"
          >
            <FirstPage project={p} className="aspect-[1/1.3] w-full" />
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
      <p className="text-sm leading-[1.45]">
        The .zip holds the sources of <strong className="font-semibold text-strong">{project.name}</strong>, without build files.
      </p>
      <label className="mt-3 flex items-center gap-2 text-sm">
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
    <div className="texo-slide-in-up max-w-3xl">
      <h1 className="mb-3 text-3xl font-semibold text-strong">Start your first paper</h1>
      <p>
        Start from a template below,{" "}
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
          <h2 className="flex h-7 items-center font-semibold text-strong">{category}</h2>
          <ul>
            {TEMPLATES.filter((t) => t.category === category).map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => onPick(t.id)} className="-mx-2 flex min-h-7 w-[calc(100%+1rem)] gap-3 px-2 py-0.5 text-left hover:bg-surface-2">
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
