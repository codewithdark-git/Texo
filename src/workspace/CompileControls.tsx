import { Glyph, Loader2 } from "../components/icons";
import type { Compiler, Engine } from "../lib/api";
import { Menu, type MenuItem } from "../components/Menu";
import { formatKeys } from "../commands/keys";
import { KEYS } from "../commands/shortcuts";
import { useCompile } from "./compileStore";
import { documentName } from "./documents";
import { useWorkspace } from "./store";

export const ENGINE_NAMES: Record<Engine, string> = {
  pdflatex: "pdfLaTeX",
  xelatex: "XeLaTeX",
  lualatex: "LuaLaTeX",
};

export const COMPILER_NAMES: Record<Compiler, string> = {
  auto: "Automatic",
  latexmk: "latexmk",
  direct: "Engine directly",
  tectonic: "Tectonic (built-in)",
};

/** The Compile button, its stop state, and the engine/compiler menu. */
export function CompileControls() {
  const c = useCompile();
  const engine = useWorkspace((s) => s.project?.engine ?? "pdflatex");
  const main = useWorkspace((s) => s.project?.mainDocument);
  const files = useWorkspace((s) => s.files);
  const document = c.target?.document ?? main;
  const pinned = c.target?.pinned;
  const name = document && documentName(document, files);
  /** The document asks for an engine of its own, so the tick isn't what runs. */
  const required = c.target?.engineRequired && c.target.engine !== engine ? c.target.engine : null;
  const tc = c.toolchains;

  const available: Record<Compiler, boolean> = {
    auto: true,
    latexmk: !!tc?.latexmk,
    direct: !!(tc?.pdflatex || tc?.xelatex || tc?.lualatex),
    tectonic: !!tc?.tectonic,
  };
  const engineAvailable: Record<Engine, boolean> = {
    pdflatex: !!tc?.pdflatex,
    xelatex: !!tc?.xelatex,
    lualatex: !!tc?.lualatex,
  };
  const tick = (on: boolean) => (on ? <Glyph name="check" /> : <span className="inline-block w-4" />);

  const items: (MenuItem | "divider")[] = [
    ...(document
      ? [
          {
            label: `Always build ${name}`,
            hint: "whatever file is open",
            icon: tick(!!pinned),
            onSelect: () => void c.pin(pinned ? null : document),
          },
          "divider" as const,
        ]
      : []),
    ...(Object.keys(ENGINE_NAMES) as Engine[]).map((e) => ({
      label: ENGINE_NAMES[e],
      hint: required === e ? `${name} needs it` : engineAvailable[e] || c.compiler === "tectonic" ? undefined : "not installed",
      icon: tick(engine === e),
      onSelect: () => void c.setEngine(e),
    })),
    "divider",
    ...(Object.keys(COMPILER_NAMES) as Compiler[]).map((k) => ({
      label: COMPILER_NAMES[k],
      hint: available[k] ? undefined : "not installed",
      icon: tick(c.compiler === k),
      onSelect: () => void c.setCompiler(k),
    })),
    "divider",
    {
      label: "Compile automatically",
      hint: "after each save",
      icon: tick(c.auto),
      onSelect: () => c.setAuto(!c.auto),
    },
  ];

  const part = "relative flex h-[30px] items-center bg-top-accent font-semibold text-top-accent-ink hover:brightness-110";
  return (
    <div className="flex items-center gap-px">
      {c.compiling ? (
        <button type="button" onClick={() => void c.abort()} title={c.building ? `Stop compiling ${c.building}` : "Stop compiling"} className={`${part} gap-1.5 rounded-l-md px-2.5 text-sm`}>
          <Loader2 size={14} className="animate-spin" />
          Compiling
          <Glyph name="debug-stop" size={14} aria-label="Stop" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void c.compile()}
          title={`${document ? `Compile ${document}` : "Compile"} (${formatKeys(KEYS["compile.run"])})${pinned ? ". You chose to always build it." : ""}`}
          className={`${part} gap-1.5 rounded-l-md px-2.5 text-sm`}
        >
          <Glyph name="play" size={14} />
          <span className="max-w-40 truncate">{name ? `Compile ${name}` : "Compile"}</span>
        </button>
      )}
      <Menu
        trigger={({ open, toggle }) => (
          <button
            type="button"
            aria-label="Compile settings"
            aria-haspopup="menu"
            aria-expanded={open}
            title={`${ENGINE_NAMES[required ?? engine]}, ${COMPILER_NAMES[c.compiler]}`}
            onClick={toggle}
            className={`${part} rounded-r-md px-1.5`}
          >
            <Glyph name="chevron-down" size={14} />
          </button>
        )}
        items={items}
      />
    </div>
  );
}
