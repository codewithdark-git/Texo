import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, readFileSync } from "node:fs";
import * as icons from "./icons";
import { Codicon, FileIcon, fileIcon, Heart, Loader2, Sun, X } from "./icons";
import { CODICONS } from "./codicons";

const sources = import.meta.glob<string>("../**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true });
const pkg = new URL("../../node_modules/@vscode/codicons/", import.meta.url);
const glyph = (name: keyof typeof CODICONS) => `data-glyph="${String.fromCodePoint(CODICONS[name])}"`;

describe("icons", () => {
  it("only icons.tsx imports lucide-react", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(100);
    const others = Object.entries(sources)
      .filter(([, code]) => /(from|import|import\()\s*["']lucide-react/.test(code))
      .map(([path]) => path);
    expect(others).toEqual(["./icons.tsx"]);
  });

  it("draws no sparkle, wand or robot", () => {
    const code = sources["./icons.tsx"];
    const drawn = [...code.matchAll(/icon\("([\w-]+)"(?:, "([\w-]+)")?\)/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean);
    expect(drawn.length).toBeGreaterThan(100);
    for (const name of drawn) expect(name).not.toMatch(/sparkle|wand|robot|hubot|copilot|agent/);
    expect(code).not.toMatch(/lucide\.(Sparkle|Wand|Bot|Brain|Stars)/);
  });

  it("the names match the installed codicon font", () => {
    const mapping = JSON.parse(readFileSync(new URL("src/template/mapping.json", pkg), "utf8")) as Record<string, string[]>;
    const fromPackage = Object.fromEntries(Object.entries(mapping).flatMap(([code, names]) => names.map((n) => [n, Number(code)])));
    expect(CODICONS).toEqual(fromPackage);
    expect(existsSync(new URL("dist/codicon.ttf", pkg))).toBe(true);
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

  it("fill-current draws the filled glyph where there is one", () => {
    expect(renderToStaticMarkup(createElement(Heart, {}))).toContain(glyph("heart"));
    expect(renderToStaticMarkup(createElement(Heart, { className: "fill-current text-accent" }))).toContain(glyph("heart-filled"));
    expect(renderToStaticMarkup(createElement(X, { className: "fill-current" }))).toContain(glyph("close"));
  });

  it("every export renders", () => {
    for (const [name, value] of Object.entries(icons)) {
      if (!/^[A-Z]/.test(name) || name === "Codicon" || name === "FileIcon") continue;
      expect(renderToStaticMarkup(createElement(value as icons.IconType, { size: 16 })), name).toMatch(/^<(span|svg) /);
    }
    expect(renderToStaticMarkup(createElement(Sun, { size: 16 }))).toContain("lucide");
    expect(renderToStaticMarkup(createElement(Codicon, { name: "layout-sidebar-left" }))).toContain(glyph("layout-sidebar-left"));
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
