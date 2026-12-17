// Bindings for skills (src-tauri/src/skills): written guides the chat and
// the agents can read. Looking one up on GitHub or in a folder installs
// nothing; what was found waits in the app under a token until the user
// presses Install. Errors reject with a plain sentence.
import { invoke } from "@tauri-apps/api/core";

/** In this project's `.texo/skills`, or in Texo's own folder for every project. */
export type SkillScope = "project" | "all";

/** `new`: in the project, but this user hasn't allowed it. `changed`: its files are no longer the ones allowed. */
export type SkillState = "on" | "off" | "new" | "changed" | "blocked" | "broken";

export type SkillSource =
  | { kind: "texo" }
  /** `branch` is null when the link named one exact version; `HEAD` is the main one. */
  | { kind: "github"; repo: string; path: string; branch: string | null; commit: string }
  | { kind: "folder"; from: string }
  | { kind: "found" };

export interface InstalledSkill {
  /** What people type: `clear-abstract`. */
  name: string;
  title: string;
  description: string;
  scope: SkillScope;
  state: SkillState;
  source: SkillSource;
  /** Why it can't be used. */
  problem: string | null;
  /** This version of Texo has newer text for it. */
  newer: boolean;
}

export interface AvailableSkill {
  name: string;
  title: string;
  description: string;
}

export interface SkillsList {
  installed: InstalledSkill[];
  available: AvailableSkill[];
}

/** Everything to see about a skill before it is installed or allowed. */
export interface SkillText {
  name: string;
  title: string;
  description: string;
  license: string | null;
  author: string | null;
  compatibility: string | null;
  /** SKILL.md first. */
  files: { path: string; text: string }[];
  /** Programs it has or came with. Texo doesn't run them. */
  programs: string[];
  leftOut: string[];
  hash: string;
}

export interface SkillDetail {
  installed: InstalledSkill;
  /** Null when its files can't be read as a skill. */
  text: SkillText | null;
}

export interface FoundSkill {
  /** Its folder in the repository or the chosen folder; empty for the top. */
  path: string;
  source: SkillSource;
  text: SkillText | null;
  problem: string | null;
}

export interface FoundSkills {
  token: string;
  skills: FoundSkill[];
}

export type SkillPick = { kind: "bundled"; name: string } | { kind: "found"; token: string; index: number };

export interface SkillChange {
  path: string;
  /** Null: the file is new. */
  oldText: string | null;
  /** Null: the file is gone. */
  newText: string | null;
}

export interface SkillUpdate {
  token: string;
  changes: SkillChange[];
  programs: string[];
}

export const skillsApi = {
  list: (path: string) => invoke<SkillsList>("skills_list", { path }),
  get: (path: string, name: string, scope: SkillScope) => invoke<SkillDetail>("skills_get", { path, name, scope }),
  getAvailable: (name: string) => invoke<SkillText>("skills_get_available", { name }),
  fromGithub: (link: string) => invoke<FoundSkills>("skills_from_github", { link }),
  fromFolder: (dir: string) => invoke<FoundSkills>("skills_from_folder", { dir }),
  install: (path: string, scope: SkillScope, pick: SkillPick) => invoke<void>("skills_install", { path, scope, pick }),
  /** `hash` is of the text the user was shown; other text is refused. */
  allow: (path: string, name: string, scope: SkillScope, hash: string) => invoke<void>("skills_allow", { path, name, scope, hash }),
  setEnabled: (path: string, name: string, scope: SkillScope, on: boolean) => invoke<void>("skills_set_enabled", { path, name, scope, on }),
  /** True when it went to the Recycle Bin. */
  remove: (path: string, name: string, scope: SkillScope) => invoke<boolean>("skills_remove", { path, name, scope }),
  /** Null: nothing newer. */
  checkUpdate: (path: string, name: string, scope: SkillScope) => invoke<SkillUpdate | null>("skills_check_update", { path, name, scope }),
  update: (path: string, name: string, scope: SkillScope, token: string) => invoke<void>("skills_update", { path, name, scope, token }),
};
