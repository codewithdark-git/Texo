// Every text colour must be readable on every background it sits on, in both
// themes (4.5:1, WCAG AA), read from the tokens in styles.css. The code
// editor's themes must use the same values.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { editor } from "monaco-editor/editor";
import { texoDark, texoLight } from "./editor/themes";

// Read from disk: Vitest doesn't process CSS, so `styles.css?raw` comes back empty.
const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The custom properties in the first block that follows `selector {`. */
function tokens(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no ${selector} block`);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  const found = Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  for (const [name, value] of Object.entries(found)) {
    const ref = /^var\(--([\w-]+)\)$/.exec(value)?.[1];
    if (ref) found[name] = found[ref];
  }
  return found;
}

const dark = tokens(":root");
const light = tokens(':root[data-theme="light"]');

function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`not a six-digit colour: ${hex}`);
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const BACKGROUNDS = ["bg", "surface", "surface-2", "input"];
const TEXTS = ["text", "strong", "muted", "link", "info", "danger", "warning", "success"];

/** [text, background] pairs outside that grid. */
const PAIRS: [string, string][] = [
  ["accent-ink", "accent"],
  ["accent-ink", "accent-strong"],
  ["selected-ink", "selected"],
  ["link", "selected"],
  // The danger button under the pointer: the editor colour on the danger fill.
  ["bg", "danger"],
  ["text", "selection"],
];

describe.each([
  ["dark", dark, texoDark],
  ["light", light, texoLight],
] as [string, Record<string, string>, editor.IStandaloneThemeData][])("the %s theme", (_, t, theme) => {
  it.each(TEXTS.flatMap((text) => BACKGROUNDS.map((bg) => [text, bg])))("%s text reads on %s", (text, bg) => {
    expect(contrast(t[text], t[bg])).toBeGreaterThanOrEqual(4.5);
  });

  it.each(PAIRS)("%s reads on %s", (text, bg) => {
    expect(contrast(t[text], t[bg])).toBeGreaterThanOrEqual(4.5);
  });

  it("the focus line and file icons stand out from what is around them (3:1)", () => {
    for (const bg of BACKGROUNDS.slice(0, 2)) {
      for (const mark of ["accent", "file-tex", "file-media"]) expect(contrast(t[mark], t[bg]), `${mark} on ${bg}`).toBeGreaterThanOrEqual(3);
    }
  });

  it("the code editor uses the same values", () => {
    const same: [string, string][] = [
      ["editor.background", "bg"],
      ["editor.foreground", "text"],
      ["editor.selectionBackground", "selection"],
      ["editorWidget.background", "surface"],
      ["editorWidget.border", "border-strong"],
      ["input.background", "input"],
      ["focusBorder", "accent"],
      ["button.hoverBackground", "accent-strong"],
      ["textLink.foreground", "link"],
      ["list.hoverBackground", "surface-2"],
      ["list.activeSelectionBackground", "selected"],
      ["list.activeSelectionForeground", "selected-ink"],
      ["editorError.foreground", "danger"],
      ["editorWarning.foreground", "warning"],
    ];
    for (const [id, token] of same) expect(theme.colors[id], id).toBe(t[token]);
  });

  it("every syntax colour reads on the editor and on the current line", () => {
    expect(theme.rules.length).toBeGreaterThan(20);
    for (const { token, foreground } of theme.rules) {
      for (const bg of ["editor.background", "editor.lineHighlightBackground"]) {
        expect(contrast(foreground!, theme.colors[bg]), `${token} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe("the tokens", () => {
  it("the light theme is the same whether chosen or taken from the system", () => {
    expect(tokens(":root:not([data-theme])")).toEqual(light);
  });

  it("both themes set the same colours", () => {
    const colours = (t: Record<string, string>) => Object.keys(t).filter((k) => !/^(dur-|shadow-panel)/.test(k));
    expect(colours(light).sort()).toEqual(colours(dark).sort());
  });

  it("accent-coloured text uses the link colour, and grey text turns to the row's ink when selected", () => {
    expect(css).toMatch(/--text-color-accent:\s*var\(--link\)/);
    expect(css).toMatch(/\.bg-selected \.text-muted,\s*\.bg-selected\.text-muted\s*\{\s*color:\s*inherit/);
  });

  it("has a Tailwind name for each of the new ones", () => {
    for (const name of ["input", "border-strong", "strong", "link", "selected", "selected-ink"]) expect(css).toContain(`--color-${name}: var(--${name});`);
  });
});
