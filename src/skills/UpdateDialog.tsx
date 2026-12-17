// What a newer version of a skill changes, before it takes the place of the
// installed one.
import { useMemo, useState } from "react";
import { DiffView } from "../ai/agents/DiffEditors";
import { Button, Modal } from "../components/Dialog";
import type { InstalledSkill, SkillChange, SkillUpdate } from "../lib/skillsApi";
import { programsText } from "./skillsLogic";
import { useSkills } from "./skillsStore";

/** "references/a.md (new)" */
export function changeLabel(c: SkillChange): string {
  return c.oldText === null ? `${c.path} (new)` : c.newText === null ? `${c.path} (removed)` : c.path;
}

/** The first line of the new text that isn't as it was, counted from 1. */
export function firstChange(c: SkillChange): number {
  const was = (c.oldText ?? "").split("\n");
  const now = (c.newText ?? "").split("\n");
  const at = now.findIndex((line, i) => line !== was[i]);
  return at < 0 ? now.length : at + 1;
}

export function UpdateDialog({ project, skill, update, onClose }: { project: string; skill: InstalledSkill; update: SkillUpdate; onClose: () => void }) {
  const [picked, setPicked] = useState(0);
  const busy = useSkills((s) => s.busy);
  const change = update.changes[picked];
  const programs = programsText(update.programs);
  // The change itself is often far down a long text.
  const reveal = useMemo(() => (change ? { line: firstChange(change), n: picked } : null), [change, picked]);
  return (
    <Modal title={`Update the skill ${skill.title}`} onClose={onClose} extraWide>
      <div className="mb-2 flex items-center gap-2 text-sm">
        {update.changes.length > 1 ? (
          <select
            aria-label="Changed file"
            value={picked}
            onChange={(e) => setPicked(Number(e.target.value))}
            className="h-[30px] max-w-[420px] min-w-0 rounded-sm border border-border-strong bg-input px-2 text-sm"
          >
            {update.changes.map((c, i) => (
              <option key={c.path} value={i}>
                {changeLabel(c)}
              </option>
            ))}
          </select>
        ) : (
          change && <span className="font-mono text-xs">{changeLabel(change)}</span>
        )}
      </div>
      <p className="mb-1 text-xs text-muted">Lines marked − go away, and lines marked + are new.</p>
      <div className="h-[52vh] overflow-hidden border border-border">
        {change && <DiffView path={`skill-${skill.scope}-${skill.name}/${change.path}`} original={change.oldText ?? ""} modified={change.newText ?? ""} readOnly reveal={reveal} />}
      </div>
      {programs && <p className="mt-2 text-sm text-muted">{programs}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onClose}>Keep what I have</Button>
        <Button
          variant="primary"
          disabled={busy}
          onClick={() =>
            void useSkills
              .getState()
              .update(project, skill, update.token)
              .then((ok) => ok && onClose())
          }
        >
          Update
        </Button>
      </div>
    </Modal>
  );
}
