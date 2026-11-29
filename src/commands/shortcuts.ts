// Every keyboard shortcut in one place: KEYS is what commands register with,
// and the shortcuts dialog lists `shortcutGroups()`.
//
// Code/Visual is Ctrl+Shift+Y because Ctrl+Shift+V pastes as plain text in the
// editors, where the switch is needed. The editors take their own keys first,
// so Ctrl+B is Bold and Ctrl+Shift+M an inline formula there.

import { trashName } from "../ui";
import { VISIBLE_VIEWS, type View } from "../workspace/layoutStore";
import { formatAllKeys } from "./keys";

/** The keys of each command in an open project, by command id. */
export const KEYS = {
  "palette.files": "Ctrl+P",
  "palette.commands": "Ctrl+Shift+P / F1",
  "file.save": "Ctrl+S",
  "file.closeTab": "Ctrl+W",
  "file.nextTab": "Ctrl+Tab",
  "file.previousTab": "Ctrl+Shift+Tab",
  "compile.run": "Ctrl+Enter",
  "view.explorer": "Ctrl+Shift+E",
  "view.search": "Ctrl+Shift+F",
  "view.history": "Ctrl+Shift+H",
  "view.tasks": "Ctrl+Shift+J",
  "view.extensions": "Ctrl+Shift+X",
  "view.problems": "Ctrl+Shift+M",
  "view.output": "Ctrl+Shift+U",
  "view.toggleSidebar": "Ctrl+Shift+B / Ctrl+B",
  "view.toggleChat": "Ctrl+Alt+B",
  "view.split": "Ctrl+\\",
  "view.toggleVisual": "Ctrl+Shift+Y",
  "view.zoomIn": "Ctrl+=",
  "view.zoomOut": "Ctrl+-",
  "view.zoomReset": "Ctrl+0",
  "chat.focus": "Ctrl+J",
  "chat.openTab": "Ctrl+Shift+A",
  "app.settings": "Ctrl+,",
  "app.shortcuts": "Ctrl+Shift+/",
} as const satisfies Record<string, string>;

/** The projects list's own keys. */
export const PROJECTS_KEYS = {
  "projects.new": "Ctrl+N",
  "projects.openFolder": "Ctrl+O",
  "projects.importZip": "Ctrl+Shift+O",
  "projects.search": "Ctrl+F",
} as const satisfies Record<string, string>;

export interface ShortcutRow {
  keys: string;
  title: string;
}

export interface ShortcutGroup {
  title: string;
  rows: ShortcutRow[];
}

const key = (id: keyof typeof KEYS, title: string): ShortcutRow => ({ keys: formatAllKeys(KEYS[id]), title });
const projects = (id: keyof typeof PROJECTS_KEYS, title: string): ShortcutRow => ({ keys: formatAllKeys(PROJECTS_KEYS[id]), title });
/** Keys an editor or a list handles itself. */
const own = (keys: string, title: string): ShortcutRow => ({ keys, title });

export function shortcutGroups(visible: readonly View[] = VISIBLE_VIEWS): ShortcutGroup[] {
  return [
    {
      title: "General",
      rows: [
        key("palette.files", "Go to a file"),
        key("palette.commands", "Find and run any command (in the code editor F1 lists its own commands)"),
        key("compile.run", "Compile"),
        key("file.save", "Save (Texo also saves automatically)"),
        key("file.closeTab", "Close the current tab"),
        own(`${formatAllKeys(KEYS["file.nextTab"])} / ${formatAllKeys(KEYS["file.previousTab"])}`, "Next / previous tab"),
        key("app.settings", "Settings"),
        key("app.shortcuts", "This list"),
      ],
    },
    {
      title: "View",
      rows: [
        key("view.explorer", "Explorer"),
        key("view.search", "Search in all files"),
        key("view.history", "History"),
        key("view.tasks", "Background tasks"),
        ...(visible.includes("extensions") ? [key("view.extensions", "Extensions")] : []),
        key("view.problems", "Problems (an inline formula in the Visual editor)"),
        key("view.output", "Output"),
        key("view.toggleSidebar", "Show or hide the side bar (Ctrl+B is Bold in the editors)"),
        key("view.toggleChat", "Show or hide the chat"),
        key("view.split", "Editor and PDF side by side"),
        key("view.toggleVisual", "Switch between Code and Visual"),
      ],
    },
    {
      title: "Code editor",
      rows: [
        own("Ctrl+B / Ctrl+I", "Bold / italic (\\emph)"),
        own("Ctrl+/", "Comment or uncomment lines"),
        own("Ctrl+F / Ctrl+H", "Find / replace"),
        own("Alt+Z", "Toggle word wrap"),
        own(`${KEYS["view.zoomIn"]} / ${KEYS["view.zoomOut"]} / ${KEYS["view.zoomReset"]}`, "Zoom in / out / reset"),
        own("F1", "All editor commands"),
      ],
    },
    {
      title: "Visual editor",
      rows: [
        own("Ctrl+B / Ctrl+I / Ctrl+U", "Bold / italic / underline"),
        own("Ctrl+E", "Monospace"),
        own("Ctrl+Shift+M", "Inline formula"),
        own("Ctrl+K", "Link"),
        own("Ctrl+Alt+1..4 / Ctrl+Alt+0", "Heading level / normal text"),
        own("Ctrl+] / Ctrl+[", "Larger / smaller text"),
        own("Tab / Shift+Tab", "Indent / outdent list item"),
        own('"# ", "- ", "1. ", "**text**", "$x$"', "Markdown-style shortcuts"),
        own("/", "Insert menu"),
        own("Ctrl+F / Ctrl+H", "Find / replace"),
      ],
    },
    {
      title: "Chat",
      rows: [
        key("chat.focus", "Go to the chat box"),
        key("chat.openTab", "Open the chat as a tab"),
        own("/ (in the chat box)", "Start an agent: /fix, /review, /respond, /task"),
      ],
    },
    {
      title: "PDF",
      rows: [
        own("Ctrl+Alt+J", "Show the cursor's position in the PDF"),
        own("Double-click", "Jump from the PDF to the source"),
        own("Ctrl+F", "Find in the PDF (when it has focus)"),
        own("Ctrl+mouse wheel", "Zoom the PDF"),
      ],
    },
    {
      title: "Files",
      rows: [own("F2", "Rename the selected file"), own("Delete", `Move the selected file to the ${trashName}`)],
    },
    {
      title: "Projects list",
      rows: [
        projects("projects.new", "New project"),
        projects("projects.openFolder", "Open a folder"),
        projects("projects.importZip", "Import a .zip"),
        own("Ctrl+F / /", "Search projects"),
      ],
    },
  ];
}
