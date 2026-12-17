// The Settings page: what it lists, how it is searched and asked for, and the
// static markup of its sections. A server render reads the stores' first state
// and runs no effects.
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn((): Promise<unknown> => new Promise(() => {})));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => {})) }));
vi.mock("@tauri-apps/api/app", () => ({ getVersion: () => new Promise(() => {}) }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ setTheme: async () => {} }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
// The editor needs a browser; the settings only reach it through the compile store.
vi.mock("../editor/completions", () => ({ completionSource: { symbols: {}, files: [] } }));
vi.mock("../editor/monaco", () => ({ monaco: { editor: { getModels: () => [], onDidCreateModel: () => ({ dispose() {} }) }, MarkerSeverity: {} } }));
vi.mock("../lib/theme", () => ({ getThemePref: () => "dark", setThemePref: () => {}, onThemeChange: () => () => {} }));

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SecretField } from "../ai/settings/SecretField";
import { ProjectCompile, ProjectGeneral, type ProjectGeneralModel } from "./ProjectSections";
import { FoundSettings, usableNumber } from "./Setting";
import {
  ALL_SECTIONS,
  countBySection,
  findSettings,
  PROJECT_SECTIONS,
  resolveSection,
  scopeOf,
  sectionLabel,
  SETTINGS,
  type SectionId,
  type SettingId,
} from "./settingsLogic";
import { useSettingsPlace, writeKept } from "./settingsStore";
import { SettingsPage } from "./SettingsPage";
import notices from "../../THIRD_PARTY_NOTICES.md?raw";
import { ChatAndAgents, NotifySetting } from "./NotifySetting";
import { noticeText } from "./noticeText";
import settingsStoreSource from "./settingsStore.ts?raw";
import secretSource from "../ai/settings/SecretField.tsx?raw";
import modelsSource from "../ai/settings/ModelsSettings.tsx?raw";
import webSource from "../ai/settings/WebSettings.tsx?raw";

const place = useSettingsPlace.getState;
const ids = Object.keys(SETTINGS) as SettingId[];
const sources = import.meta.glob<string>(["./*.tsx", "../ai/settings/*.tsx"], { query: "?raw", import: "default", eager: true });

describe("what Settings lists", () => {
  it("has the sections of the spec, each with something in it", () => {
    expect(ALL_SECTIONS.map(([, l]) => l)).toEqual([
      "Editor",
      "Appearance",
      "Compile",
      "Chat and agents",
      "Models and keys",
      "Papers and web",
      "Privacy",
      "About",
    ]);
    expect(PROJECT_SECTIONS.map(([, l]) => l)).toEqual(["General", "Compile", "Instructions", "Agents", "Environment"]);
    for (const [id] of [...ALL_SECTIONS, ...PROJECT_SECTIONS]) expect(ids.some((s) => SETTINGS[s].section === id), id).toBe(true);
  });

  it("draws every setting it lists, so a search never finds one that isn't there", () => {
    const all = Object.values(sources).join("\n");
    for (const id of ids) expect(all, id).toContain(`"${id}"`);
  });
});

describe("the search", () => {
  const find = (q: string, scope: "all" | "project" = "all") => [...(findSettings(q, scope) ?? [])];

  it("looks through names, help and other words, for every word typed", () => {
    expect(findSettings("  ", "all")).toBeNull();
    expect(find("font size")).toEqual(["editor.fontSize"]);
    expect(find("DARK")).toEqual(["appearance.theme"]);
    expect(find("blackboard")).toEqual(["appearance.look"]);
    expect(find("synctex")).toEqual(["editor.hidden"]);
    expect(find("wrap long")).toEqual(["editor.wordWrap"]);
    expect(find("nvidia")).toEqual(["models.provider"]);
    expect(find("doesn’t pick")).toEqual(["agents.models"]);
    expect(find("zzz")).toEqual([]);
  });

  it("finds a whole section by its name", () => {
    const privacy = ids.filter((id) => SETTINGS[id].section === "privacy");
    expect(find("privacy")).toEqual(expect.arrayContaining(privacy));
  });

  it("keeps to the scope, and counts per section", () => {
    expect(find("engine", "project")).toContain("project.engine");
    expect(find("engine")).not.toContain("project.engine");
    const keys = countBySection(findSettings("key", "all")!);
    expect(keys.get("models")).toBeGreaterThan(0);
    expect(keys.get("papers")).toBeGreaterThanOrEqual(4);
    expect(keys.has("appearance")).toBe(false);
  });
});

describe("asking for a section", () => {
  beforeEach(() => useSettingsPlace.setState({ scope: "all", section: { all: "editor", project: "project.general" }, query: "", focus: null }));

  it("knows its own names and the ones 1.3 used", () => {
    expect(resolveSection("privacy")).toBe("privacy");
    expect(resolveSection("ai")).toBe("models");
    expect(resolveSection("files")).toBe("editor");
    expect(resolveSection("memory")).toBe("project.instructions");
    expect(resolveSection("toString")).toBeNull();
    expect(scopeOf("project.compile")).toBe("project");
  });

  it("goes there, ends a search, and puts the keyboard in the section", () => {
    place().setQuery("font");
    place().ask("compile");
    expect(place()).toMatchObject({ scope: "all", section: { all: "compile" }, query: "", focus: "content" });
    place().focused();
    place().ask("project");
    expect(place()).toMatchObject({ scope: "project", section: { all: "compile", project: "project.general" }, focus: "content" });
  });

  it("stays where it was when no section is named, with the keyboard in the search box", () => {
    place().go("about");
    place().ask();
    expect(place()).toMatchObject({ section: { all: "about" }, focus: "search" });
    place().ask("nobody knows this");
    expect(place()).toMatchObject({ section: { all: "about" }, focus: "search" });
  });
});

describe("the page", () => {
  // A server render sees the store's first state: All projects > Editor.
  const page = (project: string | null) => renderToStaticMarkup(createElement(SettingsPage, { project }));

  it("shows one section, marked in the list, with every setting labelled", () => {
    const html = page(null);
    for (const [, label] of ALL_SECTIONS) expect(html).toContain(`>${label}</span>`);
    expect(html.split('aria-current="page"').length - 1).toBe(1);
    expect(html).toMatch(/aria-current="page"[^>]*><span[^>]*>Editor</);
    for (const id of ids) expect(html.includes(`data-setting="${id}"`), id).toBe(SETTINGS[id].section === "editor");
    // Every drop-down and number field has its name as its label.
    for (const [, id] of html.matchAll(/<(?:select|input)[^>]* id="([^"]+)"/g)) expect(html).toContain(`for="${id}"`);
  });

  it("offers This project only with a project open", () => {
    expect(page(null)).not.toContain("This project");
    const html = page("C:/p");
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>.*All projects/);
    expect(html).toContain("This project");
  });

  it("has a search box named for what it does", () => {
    expect(page(null)).toMatch(/<input[^>]*role="searchbox"[^>]*aria-label="Search settings"/);
  });
});

describe("API keys", () => {
  const field = (p: Partial<Parameters<typeof SecretField>[0]> = {}) =>
    renderToStaticMarkup(
      createElement(SecretField, { label: "Tavily key", hasKey: false, storage: null, warning: null, onSave: async () => true, onRemove: async () => true, ...p }),
    );

  it("are typed into a password field and never shown back", () => {
    expect(field()).toMatch(/<input type="password"[^>]*autoComplete="off"[^>]*value=""/);
    const saved = field({ hasKey: true, storage: "keychain" });
    expect(saved).toContain("A key is saved.");
    expect(saved).not.toContain("<input");
    expect(field({ hasKey: true, storage: "file", warning: "Saved in a file." })).toContain("Saved in a file.");
  });

  it("leave the page once sent, saved or not, and are never kept, stored or logged", () => {
    expect(secretSource).toMatch(/await onSave\(key\);\s*\/\/[^\n]*\n\s*setValue\(""\)/);
    for (const source of [secretSource, modelsSource, webSource]) expect(source).not.toMatch(/useKept|localStorage|console\.|type="text"/);
    // Every key field is the one above.
    const others = Object.entries(sources).filter(([path, s]) => /type="password"/.test(s) && !path.endsWith("SecretField.tsx"));
    expect(others.map(([path]) => path)).toEqual([]);
    expect(settingsStoreSource).toContain("Never use it for API keys.");
  });
});

describe("edits not saved yet", () => {
  it("are still there after the window closed, until they are saved or undone", async () => {
    const disk = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => void disk.set(k, v), removeItem: (k: string) => void disk.delete(k) });
    const show = (store: typeof import("./settingsStore")) => renderToStaticMarkup(createElement(() => store.useKept<string>("memory:p")[0] ?? "none"));
    writeKept("memory:p", "half a note");
    vi.resetModules();
    const next = await import("./settingsStore");
    expect(show(next)).toBe("half a note");
    next.forgetKept("memory:p");
    expect(show(next)).toBe("none");
    expect(disk.size).toBe(0);
    vi.unstubAllGlobals();
  });
});

describe("numbers", () => {
  it("apply while typing only when they can be used as they stand", () => {
    expect(usableNumber("14", 9, 32)).toBe(14);
    for (const text of ["", " ", "1", "140", "12.5", "x"]) expect(usableNumber(text, 9, 32), text).toBeNull();
  });
});

describe("This project", () => {
  const model = (patch: Partial<ProjectGeneralModel> = {}): ProjectGeneralModel => ({
    name: "Thesis",
    path: "C:/Projects/Thesis",
    external: false,
    mainDocument: "main.tex",
    mainCandidates: ["main.tex", "draft.tex"],
    setMainDocument: () => {},
    history: { enabled: true, active: true, readOnly: false, error: null, notice: null, sizeBytes: 4096, count: 3, offerGitExclude: true },
    historyError: null,
    setHistoryEnabled: () => {},
    keepHistoryOutOfGit: () => {},
    bibFiles: ["refs.bib"],
    library: { available: true, warning: null, papers: 2, saved: 1, cacheEntries: 0, cacheBytes: 0, fileBytes: 0 },
    rescanning: false,
    lastScan: null,
    rescan: () => {},
    ...patch,
  });
  const general = (patch: Partial<ProjectGeneralModel> = {}) => renderToStaticMarkup(createElement(ProjectGeneral, { model: model(patch) }));

  it("shows the name, the main document, the history and the bibliography", () => {
    const html = general();
    expect(html).toContain("C:/Projects/Thesis");
    expect(html).toContain('<option value="draft.tex">draft.tex</option>');
    expect(html).toMatch(/role="switch"[^>]*aria-label="Keep a history of this project"[^>]*aria-checked="true"/);
    expect(html).toContain("3 versions saved");
    expect(html).toContain("Keep history out of git");
    expect(html).toContain("refs.bib");
    expect(html).toMatch(/<button[^>]*>.*Scan again<\/button>/);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>[^/]*<\/span> Scan again/);
  });

  it("shows loading and empty states, and hides the git offer when there is none", () => {
    expect(general({ mainCandidates: null })).toContain("Looking…");
    expect(general({ mainCandidates: [], mainDocument: null })).toContain("None found.");
    expect(general({ bibFiles: null })).toContain("Looking for .bib files…");
    expect(general({ bibFiles: [] })).toContain("No .bib files in this project yet.");
    expect(general({ history: null })).toContain("Checking history…");
    const failed = general({ history: null, historyError: "History is locked by another program." });
    expect(failed).toContain("History is locked by another program.");
    expect(failed).not.toContain("Checking history…");
    expect(general({ history: { ...model().history!, offerGitExclude: false } })).not.toContain("Keep history out of git");
    expect(general({ lastScan: "Read 1 file: 2 entries." })).toContain("Read 1 file: 2 entries.");
  });

  it("degrades gracefully when the library is unavailable", () => {
    const html = general({ library: { available: false, warning: "Couldn't open library.db.", papers: 0, saved: 0, cacheEntries: 0, cacheBytes: 0, fileBytes: 0 } });
    expect(html).toContain("refs.bib");
    expect(html).toContain("The paper library is unavailable: Couldn&#x27;t open library.db. Your .bib files still work as usual.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*Scan again/);
  });

  it("has its own engine, and points to the compile settings of all projects", () => {
    const html = renderToStaticMarkup(createElement(ProjectCompile, { engine: "xelatex", setEngine: () => {} }));
    expect(html).toMatch(/<option value="xelatex" selected="">XeLaTeX<\/option>/);
    expect(html).toContain("Compile settings for all projects");
  });

  it("draws only what a search found", () => {
    const html = renderToStaticMarkup(
      createElement(FoundSettings.Provider, { value: new Set<SettingId>(["project.bib"]) }, createElement(ProjectGeneral, { model: model() })),
    );
    expect(html).toContain('data-setting="project.bib"');
    expect(html).not.toContain('data-setting="project.main"');
    expect(sectionLabel("project.general" satisfies SectionId)).toBe("General");
  });
});

describe("notifications about tasks", () => {
  it("are a switch under Chat and agents, on by default", () => {
    const title = "Notify me when a background task finishes or needs me";
    expect(renderToStaticMarkup(createElement(ChatAndAgents))).toContain(title);
    const html = renderToStaticMarkup(createElement(NotifySetting));
    expect(html).toContain(title);
    expect(html).toMatch(/checked=""|aria-checked="true"/);
  });
});

describe("the third-party notices", () => {
  it("read as plain text, with every link's address", () => {
    const text = noticeText(notices);
    expect(text.length).toBeGreaterThan(500);
    expect(text).not.toMatch(/^#|^> |`|\]\(/m);
    for (const url of notices.match(/https?:\/\/[^\s)>\]`]+/g) ?? []) expect(text).toContain(url);
    expect(noticeText("# A\n\nOne [b](https://x.y)\nline.\n\n> Said `c`")).toBe("A\n\nOne b (https://x.y) line.\n\nSaid c");
  });
});
