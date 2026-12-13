import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, readFileSync } from "node:fs";
import * as icons from "./icons";
import { Glyph, FileIcon, fileIcon, Heart, Loader2, X } from "./icons";
import { GLYPHS } from "./glyphs";

const sources = import.meta.glob<string>("../**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true });
const pkg = new URL("../../node_modules/@phosphor-icons/web/src/", import.meta.url);
const glyph = (name: keyof typeof GLYPHS) => `data-glyph="${String.fromCodePoint(GLYPHS[name][0])}"`;

describe("icons", () => {
  it("one set: no other icon library, and only icons.tsx reads the glyphs", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    const code = Object.entries(sources).filter(([path]) => !path.endsWith(".test.ts"));
    expect(code.filter(([, s]) => /from\s*["'](lucide-react|@vscode\/codicons)/.test(s)).map(([p]) => p)).toEqual([]);
    expect(code.filter(([, s]) => /from\s*["'][./\w]*glyphs["']/.test(s)).map(([p]) => p)).toEqual(["./icons.tsx"]);
  });

  it("draws no sparkle, wand or robot", () => {
    const code = sources["./icons.tsx"];
    const drawn = [...code.matchAll(/icon\("([\w-]+)"(?:, "([\w-]+)")?\)/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean);
    expect(drawn.length).toBeGreaterThan(100);
    for (const name of drawn) expect(name).not.toMatch(/sparkle|wand|robot|hubot|copilot|agent/);
    expect(code).not.toMatch(/lucide\.(Sparkle|Wand|Bot|Brain|Stars)/);
  });

  it.each(["regular", "fill"])("every character is the drawing it names in the installed %s font", (weight) => {
    const { icons: all } = JSON.parse(readFileSync(new URL(`${weight}/selection.json`, pkg), "utf8")) as { icons: { properties: { name: string; code: number } }[] };
    const codes = new Map(all.flatMap(({ properties: p }) => p.name.split(",").map((n) => [n.trim().replace(/-fill$/, ""), p.code] as const)));
    for (const [name, [code, drawing]] of Object.entries(GLYPHS)) expect(codes.get(drawing), `${name}: ${drawing}`).toBe(code);
    expect(existsSync(new URL(weight === "fill" ? "fill/Phosphor-Fill.woff2" : "regular/Phosphor.woff2", pkg))).toBe(true);
  });

  it("takes the props lucide icons took, and is hidden from screen readers unless named", () => {
    const html = renderToStaticMarkup(createElement(X, { size: 13, className: "shrink-0 text-muted", strokeWidth: 3 }));
    expect(html).toContain(glyph("close"));
    expect(html).toContain("font-size:13px");
    expect(html).toContain('class="texo-icon shrink-0 text-muted"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toMatch(/stroke/i);
    const named = renderToStaticMarkup(createElement(Loader2, { "aria-label": "Searching" }));
    expect(named).toContain('role="img"');
    expect(named).toContain('aria-label="Searching"');
    expect(named).not.toContain("aria-hidden");
  });

  it("draws what is switched on solid", () => {
    expect(renderToStaticMarkup(createElement(Heart, {}))).not.toContain("data-filled");
    expect(renderToStaticMarkup(createElement(Heart, { className: "fill-current text-accent" }))).toContain("data-filled");
    expect(renderToStaticMarkup(createElement(Glyph, { name: "files", filled: true }))).toContain("data-filled");
    expect(renderToStaticMarkup(createElement(Glyph, { name: "circle-filled" }))).toContain("data-filled");
  });

  it("every export renders", () => {
    for (const [name, value] of Object.entries(icons)) {
      if (!/^[A-Z]/.test(name) || name === "Glyph" || name === "FileIcon") continue;
      expect(renderToStaticMarkup(createElement(value as icons.IconType, { size: 16 })), name).toMatch(/^<span /);
    }
    expect(renderToStaticMarkup(createElement(Glyph, { name: "layout-sidebar-left" }))).toContain(glyph("layout-sidebar-left"));
  });

  it("FileIcon picks by extension, folders by whether they are open", () => {
    expect(fileIcon("sections/Method.TEX")).toEqual({ name: "file-code", tone: "text-file-tex" });
    expect(fileIcon("references.bib").name).toBe("references");
    expect(fileIcon("main.pdf").name).toBe("file-pdf");
    expect(fileIcon("fig/plot.png").name).toBe("file-media");
    expect(fileIcon("data.csv").name).toBe("table");
    expect(fileIcon("Makefile").name).toBe("file");
    expect(fileIcon("notes.tex", true).name).toBe("folder");
    expect(fileIcon("data", true, true).name).toBe("folder-opened");
    expect(renderToStaticMarkup(createElement(FileIcon, { path: "a.bib", size: 14 }))).toContain("font-size:14px");
  });
});
