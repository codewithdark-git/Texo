// The row under the window's own frame: the way back to the projects, the
// menus, the search box that opens the palette, Compile, and what shows
// around the editor.
import { Codicon, type CodiconName } from "../components/icons";
import { formatKeys, runCommand } from "../commands/registry";
import { KEYS } from "../commands/shortcuts";
import { CompileControls } from "./CompileControls";
import { MenuBar } from "./MenuBar";

function Toggle({ command, label, icon, on, keys }: { command: string; label: string; icon: CodiconName; on: boolean; keys?: string }) {
  const name = `${on ? "Hide" : "Show"} the ${label}`;
  return (
    <button
      type="button"
      aria-label={`The ${label}`}
      aria-pressed={on}
      title={keys ? `${name} (${formatKeys(keys)})` : name}
      onClick={() => runCommand(command)}
      className={`grid h-[22px] w-7 shrink-0 place-items-center rounded-[4px] hover:bg-surface-2 ${on ? "text-strong" : "text-muted hover:text-text"}`}
    >
      <Codicon name={icon} />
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
    <header className="flex h-[35px] shrink-0 items-center gap-2 border-b border-border bg-surface pr-2 pl-1.5">
      <div className="flex min-w-max flex-1 items-center">
        <button
          type="button"
          onClick={onBack}
          aria-label="Texo: back to your projects"
          title="Back to your projects"
          className="rounded-[4px] px-2 py-0.5 font-[Cambria,Georgia,serif] text-sm font-semibold text-strong hover:bg-surface-2"
        >
          Texo
        </button>
        <MenuBar />
      </div>
      <button
        type="button"
        onClick={() => runCommand("palette.files")}
        aria-label={`${name}: go to a file`}
        title={`Go to a file (${formatKeys(KEYS["palette.files"])}), or run any command (${formatKeys(KEYS["palette.commands"])})`}
        className="flex h-6 w-[min(460px,34vw)] min-w-0 items-center justify-center gap-1.5 rounded-[5px] border border-border-strong px-2 text-[13px] text-muted hover:bg-surface-2"
      >
        <Codicon name="search" size={14} />
        <span className="truncate">{name}</span>
      </button>
      <div className="flex min-w-max flex-1 items-center justify-end gap-2">
        <CompileControls />
        <div className="flex">
          <Toggle command="view.toggleSidebar" label="side bar" icon="layout-sidebar-left" on={sidebar} keys={KEYS["view.toggleSidebar"]} />
          <Toggle command="view.togglePanel" label="panel" icon="layout-panel" on={panel} />
          <Toggle command="view.toggleChat" label="chat" icon="layout-sidebar-right" on={chat} keys={KEYS["view.toggleChat"]} />
        </div>
      </div>
    </header>
  );
}
