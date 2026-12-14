// The project's files as a tree: rows that the arrow keys walk through,
// with the file actions on the header and in the right-click menu.
import { useCallback, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import { Glyph, ExternalLink, FileIcon, FilePlus, FolderOpen, FolderPlus, Pencil, Star, Trash2, Upload } from "../components/icons";
import { ConfirmDialog, PromptDialog } from "../components/Dialog";
import { isHiddenPath, useShowHidden } from "../lib/hiddenFiles";
import { fileManagerName, trashName } from "../ui";
import { ContextMenu, type MenuItem } from "../components/Menu";
import { baseName, buildTree, joinPath, nativePath, parentDir, type TreeNode } from "./paths";
import { useWorkspace } from "./store";
import { IconButton, SectionHeader, noteClass, rowClass, selectedRowClass } from "./views/ViewHeader";

type Dialog =
  | { kind: "newFile" | "newFolder"; dir: string }
  | { kind: "rename"; node: TreeNode }
  | { kind: "delete"; node: TreeNode }
  | null;

/** The folder listing stops at this many entries. */
const MAX_LISTED = 5000;

/**
 * The row a key moves to among `rows` (what is on screen, top to bottom), or
 * null. Left goes to the folder a row is in; Right into an open folder.
 */
export function treeKeyTarget(key: string, at: number, rows: { path: string; isDir: boolean; open: boolean }[]): number | null {
  const row = rows[at];
  if (!row) return null;
  switch (key) {
    case "ArrowDown":
      return at + 1 < rows.length ? at + 1 : null;
    case "ArrowUp":
      return at > 0 ? at - 1 : null;
    case "Home":
      return 0;
    case "End":
      return rows.length - 1;
    case "ArrowRight":
      return row.isDir && row.open && rows[at + 1] && parentDir(rows[at + 1].path) === row.path ? at + 1 : null;
    case "ArrowLeft": {
      const parent = rows.findIndex((r) => r.isDir && r.path === parentDir(row.path));
      return parent >= 0 ? parent : null;
    }
    default:
      return null;
  }
}

/** The rows on screen: every node whose folders are all open. */
function visibleRows(tree: TreeNode[], expanded: Record<string, boolean>): { path: string; isDir: boolean; open: boolean }[] {
  return tree.flatMap((n) => {
    const open = n.isDir && !!expanded[n.path];
    return [{ path: n.path, isDir: n.isDir, open }, ...(open ? visibleRows(n.children, expanded) : [])];
  });
}

interface FileTreeProps {
  /** The folder files are dragged over from outside ("" for the project itself). */
  dropTarget: string | null;
  open?: boolean;
  /** Makes the header fold the tree. */
  onToggle?: () => void;
}

export function FileTree({ dropTarget, open: shown = true, onToggle }: FileTreeProps) {
  const ws = useWorkspace();
  const showHidden = useShowHidden();
  const tree = useMemo(
    () => buildTree(showHidden ? ws.files : ws.files.filter((f) => !isHiddenPath(f.path))),
    [ws.files, showHidden],
  );
  const [dialog, setDialog] = useState<Dialog>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; node: TreeNode | null } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const rowsRef = useRef<HTMLDivElement>(null);
  /** The row Tab lands on: the one last focused, else the open file. */
  const [focused, setFocused] = useState<string | null>(null);
  const rows = visibleRows(tree, ws.expanded);
  const tabStop = [focused, ws.active].find((p) => p !== null && rows.some((r) => r.path === p)) ?? rows[0]?.path;

  const onTreeKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const path = (e.target as HTMLElement).closest<HTMLElement>("[data-tree-row]")?.dataset.treeRow;
    const at = rows.findIndex((r) => r.path === path);
    const row = rows[at];
    if (!row || e.ctrlKey || e.altKey || e.metaKey) return;
    if ((e.key === "ArrowRight" && row.isDir && !row.open) || (e.key === "ArrowLeft" && row.open)) {
      e.preventDefault();
      ws.toggleDir(row.path);
      return;
    }
    const to = treeKeyTarget(e.key, at, rows);
    if (to === null) return;
    e.preventDefault();
    rowsRef.current?.querySelectorAll<HTMLElement>("[data-tree-row]")[to]?.focus();
  };

  const upload = async (dir: string) => {
    const picked = await openDialog({ multiple: true, title: "Add files to the project" });
    if (picked) await ws.importFiles(dir, Array.isArray(picked) ? picked : [picked]);
  };

  const reveal = (path: string) =>
    void revealItemInDir(nativePath(ws.project!.path, path));

  const menuItems = (node: TreeNode | null): (MenuItem | "divider")[] => {
    const dir = node ? (node.isDir ? node.path : parentDir(node.path)) : "";
    const items: (MenuItem | "divider")[] = [
      { label: "New file", icon: <FilePlus />, onSelect: () => setDialog({ kind: "newFile", dir }) },
      { label: "New folder", icon: <FolderPlus />, onSelect: () => setDialog({ kind: "newFolder", dir }) },
      { label: "Add files…", icon: <Upload />, onSelect: () => void upload(dir) },
    ];
    if (!node) return [...items, "divider", { label: `Show in ${fileManagerName}`, icon: <FolderOpen />, onSelect: () => reveal("") }];
    items.push("divider");
    if (!node.isDir && node.name.toLowerCase().endsWith(".tex") && node.path !== ws.project?.mainDocument) {
      items.push({ label: "Set as main document", icon: <Star />, onSelect: () => void ws.setMainDocument(node.path) });
    }
    if (!node.isDir && node.name.toLowerCase().endsWith(".pdf")) {
      items.push({
        label: "Open in PDF app",
        icon: <ExternalLink />,
        onSelect: () => void openPath(nativePath(ws.project!.path, node.path)),
      });
    }
    items.push(
      { label: "Rename", icon: <Pencil />, hint: "F2", onSelect: () => setDialog({ kind: "rename", node }) },
      { label: `Show in ${fileManagerName}`, icon: <FolderOpen />, onSelect: () => reveal(node.path) },
      "divider",
      { label: `Move to ${trashName}`, icon: <Trash2 />, danger: true, onSelect: () => setDialog({ kind: "delete", node }) },
    );
    return items;
  };

  const onContext = (e: MouseEvent, node: TreeNode | null) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, node });
  };

  const renderNode = (node: TreeNode, depth: number) => {
    const open = !!ws.expanded[node.path];
    const isActive = node.path === ws.active;
    const isMain = node.path === ws.project?.mainDocument;
    const isOutput = node.path === ws.project?.outputPdf;
    const dirty = ws.status[node.path]?.dirty;
    const dropHere = dropTarget === node.path && node.isDir;
    return (
      <div key={node.path} data-drop-dir={node.isDir ? node.path : undefined} className={dropHere ? "bg-surface-2" : undefined}>
        <button
          type="button"
          role="treeitem"
          aria-level={depth + 1}
          aria-expanded={node.isDir ? open : undefined}
          aria-selected={isActive}
          data-tree-row={node.path}
          tabIndex={node.path === tabStop ? 0 : -1}
          onFocus={() => setFocused(node.path)}
          onClick={() => (node.isDir ? ws.toggleDir(node.path) : void ws.openFile(node.path))}
          onContextMenu={(e) => onContext(e, node)}
          onKeyDown={(e) => {
            if (e.key === "F2") setDialog({ kind: "rename", node });
            if (e.key === "Delete") setDialog({ kind: "delete", node });
          }}
          title={node.path}
          style={{ paddingLeft: 4 + depth * 12 }}
          className={`gap-1 pr-2 ${isActive ? selectedRowClass : rowClass} ${dropHere ? "outline outline-accent -outline-offset-1" : ""}`}
        >
          <span className="w-4 shrink-0 text-muted">{node.isDir && <Glyph name="chevron-right" size={12} className={`m-0.5 transition-transform duration-[var(--dur-2)] ${open ? "rotate-90" : ""}`} />}</span>
          <FileIcon path={node.name} folder={node.isDir} open={open} />
          <span className="truncate pl-0.5">{node.name}</span>
          <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-2 text-xs text-muted">
            {isMain && <span title="The main document: built when the open file belongs to no other">main</span>}
            {isOutput && <span title="The compiled PDF. Texo updates it after each successful compile.">output</span>}
            {dirty && <span role="img" aria-label="Unsaved" className="size-2 rounded-full bg-current" />}
          </span>
        </button>
        {node.isDir && open && node.children.map((child) => renderNode(child, depth + 1))}
      </div>
    );
  };

  return (
    <div className={`flex min-h-0 flex-col ${shown ? "flex-1" : "shrink-0"}`}>
      <SectionHeader
        title={ws.project?.name ?? "Files"}
        open={shown}
        onToggle={onToggle}
        actions={
          <>
            <IconButton label="New file" icon="new-file" onClick={() => setDialog({ kind: "newFile", dir: "" })} />
            <IconButton label="New folder" icon="new-folder" onClick={() => setDialog({ kind: "newFolder", dir: "" })} />
            <IconButton label="Add files" icon={<Upload />} onClick={() => void upload("")} />
            <IconButton label="Collapse all folders" icon="collapse-all" onClick={ws.collapseAll} />
          </>
        }
      />

      {shown && (
        <div
          data-drop-dir=""
          onContextMenu={(e) => onContext(e, null)}
          className={`min-h-0 flex-1 overflow-auto px-1.5 pb-7 ${dropTarget === "" ? "bg-surface-2 outline outline-accent -outline-offset-1" : ""}`}
        >
          <div ref={rowsRef} role="tree" aria-label="Files" onKeyDown={onTreeKey}>
            {tree.map((n) => renderNode(n, 0))}
          </div>
          {tree.length === 0 && <p className={noteClass}>No files yet. Drop files here to add them.</p>}
          {ws.files.length >= MAX_LISTED && <p className={noteClass}>Showing the first 5,000 files.</p>}
        </div>
      )}

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.node)} onClose={closeMenu} />}

      {(dialog?.kind === "newFile" || dialog?.kind === "newFolder") && (
        <PromptDialog
          title={dialog.kind === "newFile" ? "New file" : "New folder"}
          label={dialog.dir ? `In ${dialog.dir}/` : "In the project root"}
          initial={dialog.kind === "newFile" ? "untitled.tex" : "figures"}
          confirmLabel="Create"
          onClose={() => setDialog(null)}
          onSubmit={(name) => {
            setDialog(null);
            void (dialog.kind === "newFile" ? ws.createFile(dialog.dir, name) : ws.createFolder(dialog.dir, name));
          }}
        />
      )}
      {dialog?.kind === "rename" && (
        <PromptDialog
          title={`Rename ${dialog.node.isDir ? "folder" : "file"}`}
          label="New name (use / to move it into a folder)"
          initial={dialog.node.name}
          confirmLabel="Rename"
          onClose={() => setDialog(null)}
          onSubmit={(name) => {
            setDialog(null);
            const to = name.includes("/") ? name : joinPath(parentDir(dialog.node.path), name);
            void ws.renamePath(dialog.node.path, to);
          }}
        />
      )}
      {dialog?.kind === "delete" && (
        <ConfirmDialog
          title={`Move ${dialog.node.isDir ? "folder" : "file"} to the ${trashName}?`}
          message={
            <>
              <strong className="text-strong">{baseName(dialog.node.path)}</strong>
              {dialog.node.isDir ? " and everything in it" : ""} will be moved to the {trashName}.
            </>
          }
          confirmLabel={`Move to ${trashName}`}
          danger
          onClose={() => setDialog(null)}
          onConfirm={() => {
            setDialog(null);
            void ws.deletePath(dialog.node.path);
          }}
        />
      )}
    </div>
  );
}
