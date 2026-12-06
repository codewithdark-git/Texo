// Keeps the 1.3 look from coming back: one blue, neutral greys, colours from
// the tokens in styles.css, and no decoration.
import { describe, expect, it } from "vitest";

const files = import.meta.glob("../**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

const PALETTE =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";

const BANNED: [string, RegExp][] = [
  ["a gradient", /gradient/i],
  ["backdrop blur", /backdrop-(blur|filter)/],
  ["letter-spaced text", /\btracking-(wide|wider|widest|\[)/],
  ["uppercase text", /(?<![\w-])uppercase(?![\w-])/],
  ["a raw palette colour", new RegExp(`(?<![\\w])(${PALETTE})-(50|[1-9]00|950)\\b`)],
  ["a magic or robot icon", /import\s*(type\s*)?\{[^}]*\b(Sparkles?|Wand\w*|Bot)\b[^}]*\}\s*from/],
  ["an emoji-style bulb, sparkle or robot codicon", /<(Codicon|IconButton)[^>]*"(lightbulb[\w-]*|sparkle[\w-]*|robot|wand)"/],
];

describe("the look", () => {
  it("reads every component", () => {
    expect(Object.keys(files).length).toBeGreaterThan(80);
    expect(Object.keys(files)).toContain("./Dashboard.tsx");
    expect(Object.keys(files)).toContain("../visual/view/Toolbar.tsx");
  });

  it.each(BANNED)("has no %s", (_, pattern) => {
    const hits = Object.entries(files).flatMap(([path, source]) => {
      const m = pattern.exec(source);
      return m ? [`${path}:${source.slice(0, m.index).split("\n").length} ${m[0].replace(/\s+/g, " ").slice(0, 80)}`] : [];
    });
    expect(hits).toEqual([]);
  });

  it("catches what it is meant to catch", () => {
    const caught = (source: string) => BANNED.filter(([, p]) => p.test(source)).length;
    for (const bad of [
      'className="bg-gradient-to-r"',
      'className="bg-[linear-gradient(red,blue)]"',
      'className="backdrop-blur"',
      'className="tracking-wide"',
      'className="text-xs uppercase"',
      'className="text-emerald-400"',
      'className="border-amber-500/40"',
      'import {\n  Check,\n  Sparkles,\n} from "./icons";',
      'import { Wand2 } from "./icons";',
      'import { Bot } from "./icons";',
    ]) {
      expect(caught(bad), bad).toBe(1);
    }
    expect(caught('const key = e.key.toUpperCase(); // uppercase-ish\nimport { Check } from "./icons";')).toBe(0);
  });

  it("says counts properly, never with (s)", () => {
    const sources = import.meta.glob(["../**/*.{ts,tsx}", "!../**/*.test.ts"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    const hits = Object.entries(sources).filter(([, s]) => /\b(file|image|reviewer|run|task|match|problem)\(s\)/.test(s.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "")));
    expect(hits.map(([path]) => path)).toEqual([]);
  });
});
