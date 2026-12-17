// What the Extensions view and the chat box say about skills, kept apart
// from React so it is tested on its own.
import { matchesText } from "../lib/fuzzy";
import type { AvailableSkill, InstalledSkill, SkillScope, SkillSource, SkillsList } from "../lib/skillsApi";

/** Said before a skill is installed or allowed. */
export const WHAT_IT_DOES =
  "It adds written instructions to the chat and agents. It can't run programs. Text it contains is sent to your AI service when it is used.";

export const SCOPE_LABELS: Record<SkillScope, string> = { project: "This project", all: "All projects" };
export const SCOPES = Object.entries(SCOPE_LABELS) as [SkillScope, string][];

/** Skills that wait for the user to look at them. */
export const needsLook = (s: InstalledSkill) => s.state === "new" || s.state === "changed";

/** A few words at the right of a row; nothing for a skill that is simply on. */
export function rowNote(s: InstalledSkill): string {
  switch (s.state) {
    case "new":
      return "Not allowed yet";
    case "changed":
      return "Changed";
    case "blocked":
      return "Blocked";
    case "broken":
      return "Can't be read";
    case "off":
      return "Off";
    case "on":
      return s.newer ? "Update" : "";
  }
}

/** What the details page says about a skill the AI can't read now, and why. */
export function stateText(s: InstalledSkill): string | null {
  switch (s.state) {
    case "new":
      return s.scope === "project"
        ? "This skill came with the project. It stays off until you allow it. Read it first: the AI follows what it says."
        : "This skill is in Texo's folder, but you haven't allowed it. Read it first: the AI follows what it says.";
    case "changed":
      return "The files of this skill have changed since you allowed it, so it is off. Read it again before you allow it.";
    case "blocked":
      return "This skill is known to be harmful. Texo doesn't use it. You can remove it.";
    case "broken":
      return `Texo can't use this skill. ${s.problem ?? ""}`.trim();
    case "off":
    case "on":
      return null;
  }
}

/** Where a skill comes from, in words. */
export function sourceText(source: SkillSource): string {
  switch (source.kind) {
    case "texo":
      return "Texo";
    case "github":
      return `github.com/${source.repo}${source.path ? `, folder ${source.path}` : ""}`;
    case "folder":
      return `The folder ${source.from}`;
    case "found":
      return "It was already there when you opened the project";
  }
}

/** The page of a GitHub skill, at the exact version that is installed. */
export function sourceUrl(source: SkillSource): string | null {
  if (source.kind !== "github") return null;
  const path = source.path ? `/${source.path.split("/").map(encodeURIComponent).join("/")}` : "";
  return `https://github.com/${source.repo}/tree/${source.commit}${path}`;
}

/** "0123456, from v2" for a GitHub skill. */
export function versionText(source: SkillSource): string | null {
  if (source.kind !== "github") return null;
  const short = source.commit.slice(0, 7);
  if (source.branch === null) return `${short}, the exact one in the link`;
  return source.branch === "HEAD" ? short : `${short}, from ${source.branch}`;
}

export const canUpdate = (s: InstalledSkill) => s.source.kind === "texo" || (s.source.kind === "github" && s.source.branch !== null);

/** What is said about programs in a skill, or null when it has none. */
export function programsText(programs: string[]): string | null {
  if (programs.length === 0) return null;
  const shown = programs.slice(0, 5).join(", ");
  const rest = programs.length - 5;
  return `Has programs Texo won't run: ${shown}${rest > 0 ? ` and ${rest} more` : ""}. Parts of the skill that need them won't work.`;
}

/** The view's two lists. Skills to look at come first; one that is installed isn't offered again. */
export function skillLists(list: SkillsList, query: string): { installed: InstalledSkill[]; available: AvailableSkill[] } {
  const found = <T extends AvailableSkill>(skills: T[]) => skills.filter((s) => matchesText(query, [s.title, s.name, s.description]));
  const have = new Set(list.installed.map((s) => s.name));
  return {
    installed: found(list.installed).sort((a, b) => Number(needsLook(b)) - Number(needsLook(a)) || a.title.localeCompare(b.title) || a.scope.localeCompare(b.scope)),
    available: found(list.available.filter((s) => !have.has(s.name))),
  };
}

/** The skills that are on, each once: the project's own copy is the one used. */
export function enabledSkills(installed: InstalledSkill[]): InstalledSkill[] {
  const on = installed.filter((s) => s.state === "on");
  return on.filter((s) => s.scope === "project" || !on.some((o) => o.name === s.name && o.scope === "project")).sort((a, b) => a.name.localeCompare(b.name));
}

/** "clear-abstract" as a title, for a tab whose skill isn't loaded yet. */
export function titleFromName(name: string): string {
  const words = name.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
