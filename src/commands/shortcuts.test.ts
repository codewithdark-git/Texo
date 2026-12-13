import { describe, expect, it } from "vitest";
import { MONACO_RESERVED } from "../ai/composer/composerLogic";
import visualKeymap from "../visual/view/keymap.ts?raw";
import { VIEWS } from "../workspace/layoutStore";
import { formatAllKeys } from "./keys";
import { KEYS, PROJECTS_KEYS, shortcutGroups } from "./shortcuts";

/** Each combination on its own: [command id, "Ctrl+Shift+P"]. */
const combos = Object.entries({ ...KEYS, ...PROJECTS_KEYS }).flatMap(([id, keys]) => keys.split(" / ").map((k) => [id, k] as const));
const project = combos.filter(([id]) => id in KEYS);

describe("KEYS", () => {
  it("has the agreed keys", () => {
    expect(KEYS).toMatchObject({
      "palette.commands": "Ctrl+Shift+P / F1",
      "palette.files": "Ctrl+P",
      "compile.run": "Ctrl+Enter",
      "chat.focus": "Ctrl+J",
      "file.closeTab": "Ctrl+W",
      "file.nextTab": "Ctrl+Tab",
      "view.explorer": "Ctrl+Shift+E",
      "view.search": "Ctrl+Shift+F",
      "view.history": "Ctrl+Shift+H",
      "view.extensions": "Ctrl+Shift+X",
      "view.problems": "Ctrl+Shift+M",
      "view.output": "Ctrl+Shift+U",
      "view.tasks": "Ctrl+Shift+J",
      "view.toggleChat": "Ctrl+Alt+B",
      "view.split": "Ctrl+\\",
      "app.settings": "Ctrl+,",
    });
    expect(KEYS["view.toggleSidebar"].split(" / ")[0]).toBe("Ctrl+Shift+B");
  });

  it("writes each one in the usual spelling, and uses none twice", () => {
    for (const [, k] of combos) expect(formatAllKeys(k)).toBe(k);
    const all = project.map(([, k]) => k);
    expect(new Set(all).size).toBe(all.length);
  });

  it("leaves paste as plain text alone", () => {
    expect(combos.map(([, k]) => k)).not.toContain("Ctrl+Shift+V");
  });

  it("takes no key from the code editor, apart from the two Texo gives it itself", () => {
    const taken = project.filter(([, k]) => MONACO_RESERVED.includes(k.toLowerCase())).map(([, k]) => k);
    expect(taken.sort()).toEqual(["Ctrl+Enter", "Ctrl+S"]);
  });

  it("shares only known keys with the Visual editor, which takes them first", () => {
    const visual = [...visualKeymap.matchAll(/"(Mod-[^"]+)":/g)].map((m) => {
      const parts = m[1].replace("Mod", "Ctrl").split("-");
      return formatAllKeys(parts.join("+"));
    });
    expect(visual).toContain("Ctrl+Shift+M");
    expect(project.map(([, k]) => k).filter((k) => visual.includes(k)).sort()).toEqual(["Ctrl+B", "Ctrl+S", "Ctrl+Shift+M"]);
  });
});

describe("shortcutGroups", () => {
  const rows = (visible?: typeof VIEWS) => shortcutGroups(visible).flatMap((g) => g.rows);

  it("lists every command's keys, Extensions only when it is on offer", () => {
    const listed = rows(VIEWS).map((r) => r.keys).join(" | ");
    for (const [id, k] of combos) expect(listed, id).toContain(k);
    expect(rows().some((r) => r.keys === "Ctrl+Shift+X")).toBe(false);
    expect(rows(VIEWS).some((r) => r.keys === "Ctrl+Shift+X")).toBe(true);
  });

  it("keeps every shortcut the 1.3 list had, apart from the moved Code/Visual switch", () => {
    const listed = rows().map((r) => r.keys).join(" | ");
    for (const k of [
      "Ctrl+P", "Ctrl+S", "Ctrl+Enter", "Ctrl+W", "Ctrl+Tab / Ctrl+Shift+Tab", "Ctrl+Shift+F", "Ctrl+Shift+B", "Ctrl+,", "Ctrl+N", "Ctrl+O",
      "Ctrl+Shift+O", "Ctrl+B / Ctrl+I", "Ctrl+/", "Ctrl+F / Ctrl+H", "Alt+Z", "Ctrl+= / Ctrl+- / Ctrl+0", "F1", "Ctrl+B / Ctrl+I / Ctrl+U",
      "Ctrl+Shift+M", "Ctrl+K", "Ctrl+Alt+1..4 / Ctrl+Alt+0", "Tab / Shift+Tab", "Ctrl+J", "Ctrl+Shift+J", "Ctrl+Shift+A", "Ctrl+Alt+J",
      "Double-click", "Ctrl+mouse wheel", "F2", "Delete", "Ctrl+Shift+/",
    ]) {
      expect(listed).toContain(k);
    }
    expect(listed).toContain("Ctrl+Shift+Y");
  });

  it("uses each row once in its group, and plain words", () => {
    for (const g of shortcutGroups(VIEWS)) {
      const keys = g.rows.map((r) => r.keys);
      expect(new Set(keys).size, g.title).toBe(keys.length);
      for (const r of g.rows) expect(`${g.title} ${r.title}`).not.toMatch(/\bAI\b/);
    }
  });
});
