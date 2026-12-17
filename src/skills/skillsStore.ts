// The open project's skills, shared by the Extensions view, the pages of
// single skills and the "/" list of the chat box.
import { create } from "zustand";
import { errorText } from "../lib/api";
import { skillsApi, type InstalledSkill, type SkillPick, type SkillScope, type SkillsList } from "../lib/skillsApi";
import { toast, trashName } from "../ui";

interface SkillsStore {
  project: string | null;
  list: SkillsList | null;
  error: string | null;
  /** Goes up whenever a skill changed, so open pages read it again. */
  version: number;
  /** One change at a time. */
  busy: boolean;
  /** Whether the "Install a skill" dialog is open. */
  adding: boolean;
  setAdding: (open: boolean) => void;
  load: (project: string) => Promise<void>;
  install: (project: string, scope: SkillScope, pick: SkillPick, title: string) => Promise<boolean>;
  allow: (project: string, skill: InstalledSkill, hash: string) => Promise<boolean>;
  setEnabled: (project: string, skill: InstalledSkill, on: boolean) => Promise<boolean>;
  remove: (project: string, skill: InstalledSkill) => Promise<boolean>;
  update: (project: string, skill: InstalledSkill, token: string) => Promise<boolean>;
}

export const useSkills = create<SkillsStore>((set, get) => {
  /** Makes a change, says what went wrong or right, and reads the list again. */
  const change = async <T>(project: string, run: () => Promise<T>, done?: (result: T) => string | null): Promise<boolean> => {
    if (get().busy) return false;
    set({ busy: true });
    try {
      const said = done?.(await run());
      if (said) toast(said, "success");
      return true;
    } catch (err) {
      toast(errorText(err), "error");
      return false;
    } finally {
      set((s) => ({ busy: false, version: s.version + 1 }));
      await get().load(project);
    }
  };
  return {
    project: null,
    list: null,
    error: null,
    version: 0,
    busy: false,
    adding: false,
    setAdding: (adding) => set({ adding }),
    load: async (project) => {
      if (get().project !== project) set({ project, list: null, error: null });
      try {
        const list = await skillsApi.list(project);
        if (get().project === project) set({ list, error: null });
      } catch (err) {
        if (get().project === project) set({ error: errorText(err) });
      }
    },
    install: (project, scope, pick, title) => change(project, () => skillsApi.install(project, scope, pick), () => `Installed the skill ${title}`),
    allow: (project, s, hash) => change(project, () => skillsApi.allow(project, s.name, s.scope, hash), () => `The AI can use the skill ${s.title} now`),
    setEnabled: (project, s, on) => change(project, () => skillsApi.setEnabled(project, s.name, s.scope, on)),
    remove: (project, s) =>
      change(
        project,
        () => skillsApi.remove(project, s.name, s.scope),
        (binned) => (binned ? `Moved the skill ${s.title} to the ${trashName}` : `Removed the skill ${s.title}`),
      ),
    update: (project, s, token) => change(project, () => skillsApi.update(project, s.name, s.scope, token), () => `Updated the skill ${s.title}`),
  };
});
