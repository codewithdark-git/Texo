// Extensions: the skills that are installed, and the ones that come with
// Texo. A row opens the skill's own tab, where it is read, installed,
// switched on and off, and removed.
import { useEffect, useState } from "react";
import { openSkillTab, skillOf, useAiTabs } from "../../ai/tabs/aiTabsStore";
import { Input } from "../../components/ui/Input";
import { InstallDialog } from "../../skills/InstallDialog";
import { needsLook, rowNote, SCOPE_LABELS, skillLists } from "../../skills/skillsLogic";
import { useSkills } from "../../skills/skillsStore";
import type { AvailableSkill, InstalledSkill } from "../../lib/skillsApi";
import { IconButton, noteClass, SectionHeader, ViewHeader } from "./ViewHeader";

function SkillRow({ skill, note, attention, chosen }: { skill: AvailableSkill; note?: string; attention?: boolean; chosen: boolean }) {
  return (
    <li>
      <button
        type="button"
        aria-current={chosen || undefined}
        onClick={() => openSkillTab(skill.name)}
        title={[skill.title, note, skill.description].filter(Boolean).join("\n")}
        className={`block w-full rounded-md py-1.5 pr-3 pl-5 text-left text-sm ${chosen ? "bg-selected text-selected-ink" : "hover:bg-surface-2"}`}
      >
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate">{skill.title}</span>
          {note && <span className={`shrink-0 text-xs ${chosen ? "" : attention ? "text-warning" : "text-muted"}`}>{note}</span>}
        </span>
        <span className={`block truncate text-xs ${chosen ? "" : "text-muted"}`}>{skill.description}</span>
      </button>
    </li>
  );
}

const keyOf = (s: InstalledSkill) => `${s.scope}/${s.name}`;

export function ExtensionsView({ project }: { project: string }) {
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState({ installed: false, available: false });
  const list = useSkills((s) => (s.project === project ? s.list : null));
  const error = useSkills((s) => s.error);
  const adding = useSkills((s) => s.adding);
  const front = useAiTabs((s) => (s.active ? skillOf(s.active) : null));
  useEffect(() => {
    void useSkills.getState().load(project);
  }, [project]);

  const q = query.trim();
  const { installed, available } = list ? skillLists(list, q) : { installed: [], available: [] };
  // A name can be there twice, for the project and for all projects.
  const twice = (s: InstalledSkill) => installed.some((o) => o.name === s.name && o.scope !== s.scope);
  const showInstalled = !closed.installed || !!q;
  const showAvailable = !closed.available || !!q;

  return (
    <section aria-label="Extensions" className="flex h-full min-h-0 flex-col">
      <ViewHeader
        title="Extensions"
        actions={<IconButton label="Install a skill from GitHub or a folder" icon="add" aria-haspopup="dialog" onClick={() => useSkills.getState().setAdding(true)} />}
      />
      <div className="shrink-0 pr-2 pb-1.5 pl-5">
        <Input
          type="search"
          value={query}
          aria-label="Search skills"
          placeholder="Search skills"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query) {
              e.stopPropagation();
              setQuery("");
            }
          }}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-7">
        {error ? (
          <p role="alert" className="px-5 py-1.5 text-sm text-danger">
            {error}
          </p>
        ) : !list ? (
          <p className={noteClass}>Loading skills…</p>
        ) : (
          <>
            {(installed.length > 0 || !q) && (
              <section aria-label="Installed">
                <SectionHeader title="Installed" count={installed.length} open={showInstalled} onToggle={() => setClosed((c) => ({ ...c, installed: showInstalled }))} />
                {showInstalled &&
                  (installed.length > 0 ? (
                    <ul>
                      {installed.map((s) => (
                        <SkillRow
                          key={keyOf(s)}
                          skill={s}
                          note={[rowNote(s), twice(s) && SCOPE_LABELS[s.scope]].filter(Boolean).join(", ")}
                          attention={needsLook(s)}
                          chosen={front === s.name}
                        />
                      ))}
                    </ul>
                  ) : (
                    <p className={noteClass}>None yet. A skill tells the chat and agents how to do one kind of job well.</p>
                  ))}
              </section>
            )}
            {available.length > 0 && (
              <section aria-label="Available">
                <SectionHeader title="Available" count={available.length} open={showAvailable} onToggle={() => setClosed((c) => ({ ...c, available: showAvailable }))} />
                {showAvailable && (
                  <ul>
                    {available.map((s) => (
                      <SkillRow key={s.name} skill={s} chosen={front === s.name} />
                    ))}
                  </ul>
                )}
              </section>
            )}
            {q && installed.length + available.length === 0 && <p className={noteClass}>No skill matches “{q}”.</p>}
          </>
        )}
      </div>
      {adding && <InstallDialog project={project} />}
    </section>
  );
}
