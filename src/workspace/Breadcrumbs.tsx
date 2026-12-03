// The row under the tabs: where the file in front is, the heading the cursor
// is under, and the switch between Code and Visual.
import { Fragment } from "react";
import { Codicon } from "../components/icons";
import { formatKeys, runCommand } from "../commands/registry";
import { KEYS } from "../commands/shortcuts";
import { showsVisual, switchMode, VISUAL_MAX_BYTES } from "./editorBridge";
import { getModel, useWorkspace, visualSupported } from "./store";
import { headingAt, useOutline } from "./useOutline";

/** Shown for text files only; a picture has no headings and no Visual mode. */
export function Breadcrumbs() {
  const active = useWorkspace((s) => s.active);
  const isText = useWorkspace((s) => (s.active ? s.views[s.active]?.kind === "text" : false));
  const line = useWorkspace((s) => s.cursor?.line ?? 0);
  const outline = useOutline();
  if (!active || !isText) return null;
  const heading = outline[headingAt(outline, line)];
  return (
    <div className="flex h-[22px] shrink-0 items-center gap-2 bg-bg pr-2 pl-3 text-[13px] text-muted">
      <nav aria-label="Where you are" className="flex min-w-0 flex-1 items-center">
        {active.split("/").map((part, i) => (
          <Fragment key={i}>
            {i > 0 && <Codicon name="chevron-right" size={14} />}
            <span className="truncate">{part}</span>
          </Fragment>
        ))}
        {heading && (
          <>
            <Codicon name="chevron-right" size={14} />
            <button type="button" title="Go to a heading" onClick={() => runCommand("palette.headings")} className="min-w-0 truncate text-left hover:text-text">
              {heading.title}
            </button>
          </>
        )}
      </nav>
      <ModeSwitch path={active} />
    </div>
  );
}

/** Opens the file in the other editor. Only .tex and .md files have two. */
export function ModeSwitch({ path }: { path: string }) {
  const modes = useWorkspace((s) => s.modes);
  if (!visualSupported(path)) return null;
  // What is on screen: a file too large for Visual shows Code whatever its saved mode.
  const visual = showsVisual(path, modes);
  const tooLarge = (getModel(path)?.getValueLength() ?? 0) > VISUAL_MAX_BYTES;
  const keys = formatKeys(KEYS["view.toggleVisual"]);
  return (
    <button
      type="button"
      disabled={tooLarge}
      title={tooLarge ? "This file is too large for the Visual editor (over 2 MB)" : visual ? `Back to the LaTeX or Markdown source (${keys})` : `Edit it as a page (${keys})`}
      onClick={() => switchMode(path, visual ? "code" : "visual")}
      className="flex h-[20px] shrink-0 items-center gap-1 rounded-[3px] px-1.5 whitespace-nowrap enabled:hover:bg-surface-2 enabled:hover:text-text disabled:opacity-50"
    >
      <Codicon name={visual ? "code" : "eye"} size={14} />
      {visual ? "Open in Code" : "Open in Visual"}
    </button>
  );
}
