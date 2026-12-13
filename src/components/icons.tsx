// Every icon in the app comes from here, drawn with the Phosphor icon font.
// What is switched on (the view you are in, a starred paper) uses the filled
// drawing. Nothing else in src names the font (icons.test.ts checks that).
import type { ComponentType, CSSProperties, HTMLAttributes } from "react";
import { GLYPHS, type GlyphName } from "./glyphs";

export type { GlyphName };

export interface IconProps extends Omit<HTMLAttributes<Element>, "color" | "children"> {
  /** Height and width, 16 by default. */
  size?: number | string;
  /** The solid drawing, for what is switched on. `fill-current` asks for it too. */
  filled?: boolean;
  /** Taken so older calls still compile; a font icon has no stroke to change. */
  strokeWidth?: number | string;
}

export type IconType = ComponentType<IconProps>;

/** Drawn solid wherever they are: dots, and the marks of Compile and Stop. */
const SOLID = /-filled$|^(star-full|play|debug-stop)$/;

/** One icon by what it stands for, such as "new-file". */
export function Glyph({ name, size = 16, filled, className = "", style, strokeWidth: _, ...rest }: IconProps & { name: GlyphName }) {
  const named = rest["aria-label"] || rest["aria-labelledby"];
  const font: CSSProperties = { fontSize: size, ...style };
  const solid = filled || SOLID.test(name) || /(^|\s)fill-current(\s|$)/.test(className);
  return (
    <span
      role={named ? "img" : undefined}
      aria-hidden={named ? undefined : true}
      {...rest}
      // Drawn by ::before, so the private-use character is never copied or read out as text.
      data-glyph={String.fromCodePoint(GLYPHS[name][0])}
      data-filled={solid || undefined}
      className={`texo-icon ${className}`.trimEnd()}
      style={font}
    />
  );
}

/** A component for one icon. */
function icon(name: GlyphName): IconType {
  const Icon = (props: IconProps) => <Glyph name={name} {...props} />;
  Icon.displayName = name;
  return Icon;
}

export const Asterisk = icon("asterisk");
export const Baseline = icon("text-colour");
export const Bold = icon("bold");
export const FileCog = icon("file-settings");
export const Italic = icon("italic");
export const ListIndentDecrease = icon("outdent");
export const ListIndentIncrease = icon("indent");
export const Moon = icon("moon");
export const Pilcrow = icon("paragraph");
export const Power = icon("power");
export const SeparatorHorizontal = icon("page-break");
export const Sigma = icon("sigma");
export const SquareSigma = icon("formula");
export const Subscript = icon("subscript");
export const Sun = icon("sun");
export const Superscript = icon("superscript");
export const TextAlignCenter = icon("align-center");
export const TextAlignEnd = icon("align-end");
export const TextAlignStart = icon("align-start");
export const TextQuote = icon("block-quote");
export const Underline = icon("underline");

// Named after the icons they replaced. Sparkles, Wand2 and Bot keep
// their names for the callers, but draw what the action is, not "AI".
export const AlertCircle = icon("error");
export const AlertTriangle = icon("warning");
export const ArrowDown = icon("arrow-down");
export const ArrowLeft = icon("arrow-left");
export const ArrowRight = icon("arrow-right");
export const ArrowUp = icon("arrow-up");
export const AtSign = icon("mention");
export const BookMarked = icon("references");
export const BookOpen = icon("book");
export const BookmarkCheck = icon("check");
export const BookmarkPlus = icon("bookmark");
export const Bot = icon("tasklist");
export const Braces = icon("json");
export const CaseSensitive = icon("case-sensitive");
export const Check = icon("check");
export const CheckCircle2 = icon("pass");
export const ChevronDown = icon("chevron-down");
export const ChevronLeft = icon("chevron-left");
export const ChevronRight = icon("chevron-right");
export const ChevronUp = icon("chevron-up");
export const ChevronsDownUp = icon("collapse-all");
export const CircleCheck = icon("pass");
export const CircleDashed = icon("circle-outline");
export const CirclePause = icon("debug-pause");
export const CircleX = icon("error");
export const ClipboardCheck = icon("checklist");
export const ClipboardCopy = icon("copy");
export const Clock = icon("clockface");
export const Code = icon("code");
export const Code2 = icon("code");
export const Columns2 = icon("split-horizontal");
export const Copy = icon("copy");
export const Crosshair = icon("target");
export const Download = icon("download");
export const Ellipsis = icon("ellipsis");
export const Eraser = icon("eraser");
export const ExternalLink = icon("link-external");
export const Eye = icon("eye");
export const File = icon("file");
export const FileArchive = icon("file-zip");
export const FileClock = icon("history");
export const FileCode2 = icon("file-code");
export const FileDiff = icon("diff-single");
export const FileDown = icon("export");
export const FileMinus = icon("diff-removed");
export const FilePen = icon("edit");
export const FilePlus = icon("new-file");
export const FilePlus2 = icon("new-file");
export const FileQuestion = icon("question");
export const FileText = icon("file-text");
export const Files = icon("files");
export const FlaskConical = icon("beaker");
export const Folder = icon("folder");
export const FolderCog = icon("folder");
export const FolderInput = icon("folder-opened");
export const FolderOpen = icon("folder-opened");
export const FolderPlus = icon("new-folder");
export const FolderSearch = icon("folder-opened");
export const Gavel = icon("law");
export const GitBranch = icon("git-branch");
export const GitMerge = icon("git-merge");
export const Globe = icon("globe");
export const Hammer = icon("tools");
export const Hash = icon("symbol-numeric");
export const Heart = icon("heart");
export const HelpCircle = icon("question");
export const History = icon("history");
export const Image = icon("file-media");
export const ImageIcon = icon("file-media");
export const Info = icon("info");
export const KeyRound = icon("key");
export const Keyboard = icon("keyboard");
export const LayoutGrid = icon("layout");
export const Library = icon("library");
export const Lightbulb = icon("lightbulb");
export const Link = icon("link");
export const List = icon("list-unordered");
export const ListChecks = icon("checklist");
export const ListOrdered = icon("list-ordered");
export const ListTodo = icon("tasklist");
export const ListTree = icon("list-tree");
export const Loader2 = icon("loading");
export const MapPin = icon("location");
export const MessageSquare = icon("comment");
export const MessageSquarePlus = icon("add");
export const MessageSquareReply = icon("reply");
export const MessagesSquare = icon("comment-discussion");
export const Minus = icon("remove");
export const MinusCircle = icon("circle-slash");
export const Monitor = icon("device-desktop");
export const MoreHorizontal = icon("ellipsis");
export const Palette = icon("symbol-color");
export const Paperclip = icon("attach");
export const Pencil = icon("edit");
export const Play = icon("play");
export const PlugZap = icon("plug");
export const Plus = icon("add");
export const PowerOff = icon("circle-slash");
export const Redo2 = icon("redo");
export const RefreshCw = icon("refresh");
export const Regex = icon("regex");
export const RotateCcw = icon("debug-restart");
export const Save = icon("save");
export const ScrollText = icon("output");
export const Search = icon("search");
export const SendHorizontal = icon("send");
export const Server = icon("server");
export const Settings = icon("settings-gear");
export const Settings2 = icon("settings-gear");
export const ShieldAlert = icon("workspace-untrusted");
export const ShieldCheck = icon("workspace-trusted");
export const SlidersHorizontal = icon("settings");
export const Sparkles = icon("lightbulb");
export const Square = icon("debug-stop");
export const Star = icon("star-empty");
export const Table = icon("table");
export const Tag = icon("tag");
export const TextSelect = icon("list-selection");
export const ThumbsDown = icon("thumbsdown");
export const ThumbsUp = icon("thumbsup");
export const Trash2 = icon("trash");
export const TriangleAlert = icon("warning");
export const Type = icon("text-size");
export const Undo2 = icon("discard");
export const Upload = icon("git-stash-pop");
export const User = icon("account");
export const UserCog = icon("person");
export const Users = icon("organization");
export const Wand2 = icon("edit");
export const WholeWord = icon("whole-word");
export const WifiOff = icon("debug-disconnect");
export const Wrench = icon("wrench");
export const X = icon("close");
export const XCircle = icon("error");

const FILE_ICONS: [RegExp, GlyphName, string][] = [
  [/\.(tex|ltx|sty|cls|tikz|dtx|ins|bst|bbx|cbx)$/, "file-code", "text-file-tex"],
  [/\.bib$/, "references", "text-warning"],
  [/\.pdf$/, "file-pdf", "text-danger"],
  [/\.(png|jpe?g|gif|svg|eps|webp|bmp|tiff?)$/, "file-media", "text-file-media"],
  [/\.(csv|tsv|dat|xlsx?)$/, "table", "text-success"],
  [/\.(md|markdown)$/, "markdown", "text-file-tex"],
  [/\.json$/, "json", "text-warning"],
  [/\.(zip|tar|gz|7z)$/, "file-zip", "text-muted"],
  [/\.(txt|log|bbl|blg|aux|toc)$/, "file-text", "text-muted"],
  [/\.(py|r|m|jl|js|ts|c|cpp|h|sh)$/, "file-code", "text-muted"],
];

interface FileIconProps extends IconProps {
  path: string;
  /** Folders only: whether it shows its contents. */
  open?: boolean;
  folder?: boolean;
}

/** The icon and colour class for a file, by its extension. */
export function fileIcon(path: string, folder = false, open = false): { name: GlyphName; tone: string } {
  if (folder) return { name: open ? "folder-opened" : "folder", tone: "text-muted" };
  const hit = FILE_ICONS.find(([ext]) => ext.test(path.toLowerCase()));
  return hit ? { name: hit[1], tone: hit[2] } : { name: "file", tone: "text-muted" };
}

/** The icon for a file or folder in a tree, tab or list. */
export function FileIcon({ path, open, folder, className = "", ...rest }: FileIconProps) {
  const { name, tone } = fileIcon(path, folder, open);
  return <Glyph name={name} className={`shrink-0 ${tone} ${className}`} {...rest} />;
}
