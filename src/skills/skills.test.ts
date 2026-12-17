import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { FoundSkills, InstalledSkill, SkillsList, SkillText } from "../lib/skillsApi";

const h = vi.hoisted(() => ({ invoke: vi.fn(), toast: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("../ui", () => ({ toast: h.toast, trashName: "Recycle Bin" }));
// Monaco needs a browser.
vi.mock("../ai/agents/DiffEditors", () => ({ DiffView: ({ original, modified }: { original: string; modified: string }) => createElement("i", null, `${original} -> ${modified}`) }));
vi.mock("../ai/tabs/aiTabsStore", () => ({ openSkillTab: vi.fn(), skillOf: () => null, useAiTabs: () => null }));
vi.mock("../components/Dialog", async (original) => ({
  ...(await original<object>()),
  Modal: ({ title, children }: { title: string; children: unknown }) => createElement("div", { "aria-label": title }, children as string),
}));
// Rendered to a string, a store's hook reads its first state; this one reads what it holds now.
vi.mock("./skillsStore", async (original) => {
  const real = await original<typeof import("./skillsStore")>();
  return { ...real, useSkills: Object.assign((pick: (s: unknown) => unknown) => pick(real.useSkills.getState()), real.useSkills) };
});

import { ExtensionsView } from "../workspace/views/ExtensionsView";
import { firstUsable, FoundDialog } from "./InstallDialog";
import { SkillInfo } from "./SkillInfo";
import { SkillPage } from "./SkillPage";
import { changeLabel, firstChange, UpdateDialog } from "./UpdateDialog";
import { canUpdate, enabledSkills, programsText, rowNote, skillLists, sourceText, sourceUrl, stateText, titleFromName, versionText, WHAT_IT_DOES } from "./skillsLogic";
import { useSkills } from "./skillsStore";

const skill = (over: Partial<InstalledSkill> = {}): InstalledSkill => ({
  name: "clear-abstract",
  title: "Clear abstract",
  description: "Write an abstract",
  scope: "project",
  state: "on",
  source: { kind: "texo" },
  problem: null,
  newer: false,
  ...over,
});
const github = { kind: "github", repo: "o/r", path: "skills/a b", branch: "HEAD", commit: "0123456789abcdef0123456789abcdef01234567" } as const;
const text = (over: Partial<SkillText> = {}): SkillText => ({
  name: "a",
  title: "A",
  description: "Does a",
  license: "MIT",
  author: null,
  compatibility: null,
  files: [{ path: "SKILL.md", text: "# Full <text> of it" }],
  programs: [],
  leftOut: [],
  hash: "h1",
  ...over,
});
const list: SkillsList = {
  installed: [skill({ title: "Zeta", name: "zeta" }), skill(), skill({ name: "found", title: "Found", state: "new", source: { kind: "found" } })],
  available: [
    { name: "clear-abstract", title: "Clear abstract", description: "Write an abstract" },
    { name: "booktabs-tables", title: "Booktabs tables", description: "Clean tables" },
  ],
};
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);

beforeEach(() => {
  h.invoke.mockReset();
  h.toast.mockReset();
  useSkills.setState({ project: "P", list, error: null, busy: false, adding: false, version: 0 });
});

describe("the lists", () => {
  it("puts skills to look at first and doesn't offer what is installed", () => {
    const all = skillLists(list, "");
    expect(all.installed.map((s) => s.name)).toEqual(["found", "clear-abstract", "zeta"]);
    expect(all.available.map((s) => s.name)).toEqual(["booktabs-tables"]);
    expect(skillLists(list, "clean TAB").available).toHaveLength(1);
    expect(skillLists(list, "clean TAB").installed).toHaveLength(0);
  });

  it("uses the project's copy of a skill that is there twice, and only skills that are on", () => {
    const on = enabledSkills([skill({ scope: "all" }), skill({ scope: "project" }), skill({ name: "b", state: "off" }), skill({ name: "c", state: "new" }), skill({ name: "d", scope: "all" })]);
    expect(on.map((s) => `${s.scope}/${s.name}`)).toEqual(["project/clear-abstract", "all/d"]);
    // A copy that isn't allowed doesn't hide the one that is on.
    expect(enabledSkills([skill({ scope: "all" }), skill({ state: "new" })]).map((s) => s.scope)).toEqual(["all"]);
  });

  it("says in words how each skill stands", () => {
    expect(rowNote(skill())).toBe("");
    expect(rowNote(skill({ newer: true }))).toBe("Update");
    expect(["off", "new", "changed", "blocked", "broken"].map((state) => rowNote(skill({ state: state as InstalledSkill["state"] })))).toEqual(["Off", "Not allowed yet", "Changed", "Blocked", "Can't be read"]);
    expect(stateText(skill())).toBeNull();
    expect(stateText(skill({ state: "new" }))).toContain("came with the project");
    expect(stateText(skill({ state: "broken", problem: "It has no readable SKILL.md file." }))).toContain("no readable SKILL.md");
  });
});

describe("where a skill comes from", () => {
  it("links to the exact version on GitHub", () => {
    expect(sourceText(github)).toBe("github.com/o/r, folder skills/a b");
    expect(sourceUrl(github)).toBe(`https://github.com/o/r/tree/${github.commit}/skills/a%20b`);
    expect(sourceUrl({ kind: "texo" })).toBeNull();
    expect(versionText(github)).toBe("0123456");
    expect(versionText({ ...github, branch: "v2" })).toBe("0123456, from v2");
    expect(versionText({ ...github, branch: null })).toContain("exact");
  });

  it("offers updates only where there can be one", () => {
    expect(canUpdate(skill())).toBe(true);
    expect(canUpdate(skill({ source: github }))).toBe(true);
    expect(canUpdate(skill({ source: { ...github, branch: null } }))).toBe(false);
    expect(canUpdate(skill({ source: { kind: "folder", from: "C:/x" } }))).toBe(false);
  });

  it("names programs", () => {
    expect(programsText([])).toBeNull();
    expect(programsText(["a.py"])).toContain("Has programs Texo won't run: a.py.");
    expect(programsText(["1", "2", "3", "4", "5", "6", "7"])).toContain("5 and 2 more");
    expect(titleFromName("plain-english")).toBe("Plain english");
  });
});

describe("the view", () => {
  it("has a search box, both lists and a way to add a skill", () => {
    const out = html(createElement(ExtensionsView, { project: "P" }));
    expect(out).toContain('aria-label="Extensions"');
    expect(out).toContain('type="search"');
    expect(out).toContain("Install a skill from GitHub or a folder");
    expect(out.indexOf("Installed")).toBeLessThan(out.indexOf("Available"));
    for (const t of ["Found", "Not allowed yet", "Clear abstract", "Booktabs tables"]) expect(out).toContain(t);
  });

  it("shows nothing of another project's skills, and the reason when they can't be read", () => {
    expect(html(createElement(ExtensionsView, { project: "Other" }))).toContain("Loading skills");
    useSkills.setState({ error: "Couldn't read." });
    expect(html(createElement(ExtensionsView, { project: "P" }))).toContain("Couldn&#x27;t read.");
  });
});

describe("before installing", () => {
  it("shows the whole text, the files, the licence, the source and what it can do", () => {
    const t = text({ files: [{ path: "SKILL.md", text: "# Full <text> of it" }, { path: "references/x.md", text: "X" }], programs: ["run.py"], leftOut: ["a.png"] });
    const out = html(createElement(SkillInfo, { text: t, source: github }));
    for (const part of [WHAT_IT_DOES.replace("'", "&#x27;"), "# Full &lt;text&gt; of it", "references/x.md", "MIT", "github.com/o/r", "Has programs Texo won", "run.py", "a.png", "0123456"]) expect(out).toContain(part);
    expect(html(createElement(SkillInfo, { text: text({ license: null }), source: { kind: "texo" } }))).toContain("Not stated");
  });

  it("lets the user pick one of several, and installs nothing that can't be used", () => {
    const found: FoundSkills = {
      token: "t",
      skills: [
        { path: "bad", source: github, text: null, problem: "It has a link to another place." },
        { path: "good", source: github, text: text({ title: "Good one" }), problem: null },
      ],
    };
    expect(firstUsable(found)).toBe(1);
    const out = html(createElement(FoundDialog, { project: "P", found, onBack: () => {}, onClose: () => {} }));
    expect(out).toContain("Choose a skill to install");
    expect(out).toContain("bad (can&#x27;t be installed)");
    for (const part of ["2 found", "This project", "All projects", ">Install</button>"]) expect(out).toContain(part);
    const bad = html(createElement(FoundDialog, { project: "P", found: { token: "t", skills: [found.skills[0]] }, onBack: () => {}, onClose: () => {} }));
    expect(bad).toContain("link to another place");
    expect(bad).toMatch(/<button[^>]*disabled=""[^>]*>Install</);
  });
});

describe("an update", () => {
  it("shows what changed, file by file, before it is made", () => {
    const changes = [
      { path: "SKILL.md", oldText: "old words", newText: "new words" },
      { path: "b.md", oldText: null, newText: "b" },
      { path: "c.md", oldText: "c", newText: null },
    ];
    const out = html(createElement(UpdateDialog, { project: "P", skill: skill(), update: { token: "t", changes, programs: ["x.py"] }, onClose: () => {} }));
    for (const part of ["old words -&gt; new words", "b.md (new)", "c.md (removed)", "x.py", "Keep what I have", ">Update</button>"]) expect(out).toContain(part);
    expect(changeLabel(changes[0])).toBe("SKILL.md");
  });

  it("starts at the first line that is different", () => {
    const at = (oldText: string | null, newText: string | null) => firstChange({ path: "a", oldText, newText });
    expect(at("a\nb\nc", "a\nB\nc")).toBe(2);
    expect(at("a", "a\nb")).toBe(2);
    expect(at("a\nb", "a")).toBe(1);
    expect(at(null, "x")).toBe(1);
  });
});

describe("a skill's page", () => {
  const page = (name: string) => html(createElement(SkillPage, { project: "P", name }));
  it("offers what fits its state", () => {
    const allowed = page("clear-abstract");
    expect(allowed).toContain("The chat and agents may use it");
    expect(allowed).toContain("Check for updates");
    expect(allowed).toContain(">Remove</button>");
    const found = page("found");
    // Nothing to allow before its text is on the page.
    expect(found).toMatch(/<button[^>]*disabled=""[^>]*>Allow this skill</);
    expect(found).toContain("stays off until you allow it");
    expect(found).not.toContain("Check for updates");
    expect(page("gone")).toContain("isn&#x27;t installed");
    expect(page("booktabs-tables")).toContain("Loading the skill");
  });
});

describe("changes", () => {
  const answer = (change: () => Promise<unknown>) => h.invoke.mockImplementation((cmd: string) => (cmd === "skills_list" ? Promise.resolve(list) : change()));

  it("go through the app, then the list is read again", async () => {
    answer(() => Promise.resolve(null));
    expect(await useSkills.getState().allow("P", skill({ scope: "project" }), "h1")).toBe(true);
    expect(h.invoke.mock.calls).toEqual([
      ["skills_allow", { path: "P", name: "clear-abstract", scope: "project", hash: "h1" }],
      ["skills_list", { path: "P" }],
    ]);
    expect(useSkills.getState()).toMatchObject({ busy: false, version: 1 });
  });

  it("say where a removed skill went", async () => {
    answer(() => Promise.resolve(true));
    await useSkills.getState().remove("P", skill());
    expect(h.toast).toHaveBeenLastCalledWith("Moved the skill Clear abstract to the Recycle Bin", "success");
    answer(() => Promise.resolve(false));
    await useSkills.getState().remove("P", skill());
    expect(h.toast).toHaveBeenLastCalledWith("Removed the skill Clear abstract", "success");
  });

  it("say why one failed", async () => {
    answer(() => Promise.reject("There is already a skill called a."));
    expect(await useSkills.getState().install("P", "all", { kind: "bundled", name: "a" }, "A")).toBe(false);
    expect(h.toast).toHaveBeenLastCalledWith("There is already a skill called a.", "error");
  });

  it("never asks the network by itself", async () => {
    answer(() => Promise.resolve(null));
    await useSkills.getState().load("P");
    expect(h.invoke.mock.calls.map(([cmd]) => cmd)).toEqual(["skills_list"]);
  });
});
