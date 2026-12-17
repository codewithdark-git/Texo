// The Settings page: sections on the left, a search box over all of them, and
// All projects / This project while a project is open. It shows as an editor
// tab, or inside SettingsDialog on the projects list. Where it is (section,
// search) lives in settingsStore.ts.
import { useDeferredValue, useEffect, useMemo, useRef, type ComponentType } from "react";
import { Tabs, panelId } from "../components/ui/Tabs";
import { Input, inputClass } from "../components/ui/Input";
import { ProjectAgents } from "../ai/settings/AgentsSettings";
import { EnvironmentSettings } from "../ai/settings/EnvironmentSettings";
import { MemorySettings } from "../ai/settings/MemorySettings";
import { ModelsSettings } from "../ai/settings/ModelsSettings";
import { PrivacySettings } from "../ai/settings/PrivacySettings";
import { WebSettings } from "../ai/settings/WebSettings";
import { AboutSettings } from "./AboutSettings";
import { AppearanceSettings, CompileSettings, EditorSettings } from "./GeneralSections";
import { ChatAndAgents } from "./NotifySetting";
import { ProjectCompile, ProjectGeneral } from "./ProjectSections";
import { FoundSettings } from "./Setting";
import { countBySection, findSettings, sectionLabel, sectionsOf, type SectionId, type SettingsScope } from "./settingsLogic";
import { useSettingsPlace } from "./settingsStore";
import { useProjectEngine, useProjectGeneral } from "./useProjectSettings";

function ProjectGeneralSection({ project }: { project: string }) {
  return <ProjectGeneral model={useProjectGeneral(project)} />;
}

function ProjectCompileSection() {
  const [engine, setEngine] = useProjectEngine();
  return <ProjectCompile engine={engine} setEngine={setEngine} />;
}

const SECTIONS: Record<SectionId, ComponentType<{ project: string }>> = {
  editor: EditorSettings,
  appearance: AppearanceSettings,
  compile: CompileSettings,
  agents: ChatAndAgents,
  models: ModelsSettings,
  papers: WebSettings,
  privacy: PrivacySettings,
  about: AboutSettings,
  "project.general": ProjectGeneralSection,
  "project.compile": ProjectCompileSection,
  "project.instructions": MemorySettings,
  "project.agents": ProjectAgents,
  "project.environment": EnvironmentSettings,
};

const SCOPES: { id: SettingsScope; label: string }[] = [
  { id: "all", label: "All projects" },
  { id: "project", label: "This project" },
];
const TABS = "settings";
const blockId = (id: SectionId) => `settings-section-${id}`;

/** `project` is the open project's folder, or null on the projects list. */
export function SettingsPage({ project }: { project: string | null }) {
  const place = useSettingsPlace();
  const scope: SettingsScope = project ? place.scope : "all";
  const section = place.section[scope];
  // The fields stay quick to type in; the results follow.
  const query = useDeferredValue(place.query);
  const found = useMemo(() => findSettings(query, scope), [query, scope]);
  const counts = useMemo(() => found && countBySection(found), [found]);
  const elsewhere = useMemo(() => {
    if (!project || !found || found.size > 0) return 0;
    return findSettings(query, scope === "all" ? "project" : "all")?.size ?? 0;
  }, [project, found, query, scope]);

  const sections = sectionsOf(scope);
  const shown = counts ? sections.filter(([id]) => counts.has(id)) : sections.filter(([id]) => id === section);

  const search = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLDivElement>(null);

  // Whoever asked for Settings gets the keyboard there; coming back to the tab does not take it.
  const { focus, focused } = place;
  useEffect(() => {
    if (!focus) return;
    focused();
    if (focus === "search") {
      search.current?.focus();
      search.current?.select();
    } else content.current?.focus();
  }, [focus, focused]);

  const searching = !!found;
  useEffect(() => {
    content.current?.scrollTo?.({ top: 0 });
  }, [section, scope, searching]);

  const pick = (id: SectionId) => {
    // Among search results, a section is a place to scroll to.
    if (found) document.getElementById(blockId(id))?.scrollIntoView({ block: "start" });
    else place.go(id);
  };

  return (
    <div className="@container/settings flex min-h-0 flex-1 flex-col bg-bg text-sm">
      <div className="flex min-h-0 flex-1 flex-col @min-[400px]/settings:grid @min-[400px]/settings:grid-cols-[clamp(136px,32%,170px)_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="hidden overflow-y-auto border-r border-border p-1.5 pt-2.5 @min-[400px]/settings:block">
          {(counts ? shown : sections).map(([id, label]) => {
            const here = !counts && id === section;
            return (
              <button
                key={id}
                type="button"
                aria-current={here ? "page" : undefined}
                onClick={() => pick(id)}
                className={`flex h-8 w-full items-center gap-2 rounded-md pr-2.5 pl-3 text-left ${here ? "bg-selected text-selected-ink" : "hover:bg-surface-2"}`}
              >
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {counts && <span className="text-xs text-muted tabular-nums">{counts.get(id)}</span>}
              </button>
            );
          })}
        </nav>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="shrink-0 px-4 pt-3.5 @min-[400px]/settings:px-6">
            <Input
              ref={search}
              type="text"
              role="searchbox"
              aria-label="Search settings"
              placeholder="Search settings"
              spellCheck={false}
              className="max-w-[640px]"
              value={place.query}
              onChange={(e) => place.setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Escape" || !place.query) return;
                // Clears the search first; a dialog around the page closes on the next press.
                e.stopPropagation();
                place.setQuery("");
              }}
            />
            {!counts && (
              <select
                aria-label="Section"
                className={`${inputClass} mt-2 @min-[400px]/settings:hidden`}
                value={section}
                onChange={(e) => place.go(e.target.value as SectionId)}
              >
                {sections.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            )}
            {project ? (
              <Tabs label="Settings for" idPrefix={TABS} items={SCOPES} value={scope} onChange={place.setScope} className="mt-1 -ml-2 h-[30px]" />
            ) : (
              <div className="h-3.5" />
            )}
          </div>

          <div
            ref={content}
            id={panelId(TABS, scope)}
            role={project ? "tabpanel" : "region"}
            aria-label={counts ? "Settings found" : sectionLabel(section)}
            tabIndex={-1}
            className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 outline-none @min-[400px]/settings:px-6"
          >
            <p role="status" className="sr-only">
              {found ? `${found.size} ${found.size === 1 ? "setting" : "settings"} found` : ""}
            </p>
            <FoundSettings.Provider value={found}>
              {shown.map(([id, label]) => {
                const Section = SECTIONS[id];
                return (
                  <section key={`${project ?? ""}:${id}`} id={blockId(id)} aria-label={label}>
                    <h2 className={counts ? "pt-4 text-base font-semibold text-strong" : "sr-only"}>{label}</h2>
                    <Section project={project ?? ""} />
                  </section>
                );
              })}
            </FoundSettings.Provider>
            {found?.size === 0 && (
              <p className="py-4 text-muted">
                No settings match “{query.trim()}”.{" "}
                {elsewhere > 0 && (
                  <button type="button" className="text-link hover:underline" onClick={() => place.setScope(scope === "all" ? "project" : "all")}>
                    Show {elsewhere} in {scope === "all" ? "This project" : "All projects"}
                  </button>
                )}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
