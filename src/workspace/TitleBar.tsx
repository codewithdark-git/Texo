// The window's top row, which also moves the window: the way back to the projects, the
// menus, the search box that opens the palette, Compile, and what shows
// around the editor.
import { Glyph, type GlyphName } from "../components/icons";
import { Wordmark } from "../components/Sidebar";
import { CONTROLS_ROOM, DRAG } from "../components/WindowBar";
import { formatKeys, runCommand } from "../commands/registry";
import { KEYS } from "../commands/shortcuts";
import { CompileControls } from "./CompileControls";
import { MenuBar } from "./MenuBar";

function Toggle({ command, label, icon, on, keys }: { command: string; label: string; icon: GlyphName; on: boolean; keys?: string }) {
  const name = `${on ? "Hide" : "Show"} the ${label}`;
  return (
    <button
      type="button"
      aria-label={`The ${label}`}
      aria-pressed={on}
      title={keys ? `${name} (${formatKeys(keys)})` : name}
      onClick={() => runCommand(command)}
      className={`grid size-[30px] shrink-0 place-items-center rounded-md hover:bg-top-hover ${on ? "text-top-ink" : "text-top-dim hover:text-top-ink"}`}
    >
      <Glyph name={icon} size={18} filled={on} />
    </button>
  );
}

interface TitleBarProps {
  /** The project's name. */
  name: string;
  onBack: () => void;
  /** What is on screen now. */
  sidebar: boolean;
  panel: boolean;
  chat: boolean;
}

export function TitleBar({ name, onBack, sidebar, panel, chat }: TitleBarProps) {
  return (
    <header {...DRAG} style={CONTROLS_ROOM} className="flex h-[46px] shrink-0 items-center gap-3 bg-top pr-2.5 pl-2 text-top-ink">
      <div {...DRAG} className="flex min-w-max flex-1 items-center">
        <button
          type="button"
          onClick={onBack}
          aria-label="Texo: back to your projects"
          title="Back to your projects"
          className="mr-1 rounded-md px-2 py-0.5 text-[21px] leading-7 text-top-ink hover:bg-top-hover"
        >
          <Wordmark />
        </button>
        <MenuBar />
      </div>
      <button
        type="button"
        onClick={() => runCommand("palette.files")}
        aria-label={`${name}: go to a file`}
        title={`Go to a file (${formatKeys(KEYS["palette.files"])}), or run any command (${formatKeys(KEYS["palette.commands"])})`}
        className="group flex h-[30px] w-[min(440px,34vw)] min-w-0 items-center gap-2 rounded-lg bg-top-field px-2.5 text-sm text-top-dim hover:bg-top-hover hover:text-top-ink"
      >
        <Glyph name="search" size={14} />
        <span className="min-w-0 flex-1 truncate text-left">{name}</span>
        <kbd className="shrink-0 font-sans text-xs opacity-80">{formatKeys(KEYS["palette.files"])}</kbd>
      </button>
      <div {...DRAG} className="flex min-w-max flex-1 items-center justify-end gap-2">
        <CompileControls />
        <div className="flex">
          <Toggle command="view.toggleSidebar" label="side bar" icon="layout-sidebar-left" on={sidebar} keys={KEYS["view.toggleSidebar"]} />
          <Toggle command="view.togglePanel" label="panel" icon="layout-panel" on={panel} />
          <Toggle command="view.toggleChat" label="chat" icon="comment-discussion" on={chat} keys={KEYS["view.toggleChat"]} />
        </div>
      </div>
    </header>
  );
}
