import { Codicon, Loader2 } from "../components/icons";
import type { Compiler, Engine } from "../lib/api";
import { Menu, type MenuItem } from "../components/Menu";
import { formatKeys } from "../commands/keys";
import { KEYS } from "../commands/shortcuts";
import { useCompile } from "./compileStore";
import { baseName } from "./paths";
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
  const tick = (on: boolean) => (on ? <Codicon name="check" /> : <span className="inline-block w-4" />);

  const items: (MenuItem | "divider")[] = [
    ...(Object.keys(ENGINE_NAMES) as Engine[]).map((e) => ({
      label: ENGINE_NAMES[e],
      hint: engineAvailable[e] || c.compiler === "tectonic" ? undefined : "not installed",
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

  const part = "flex h-6 items-center bg-accent text-accent-ink hover:bg-accent-strong";
  return (
    <div className="flex items-center gap-px">
      {c.compiling ? (
        <button type="button" onClick={() => void c.abort()} title="Stop compiling" className={`${part} gap-1.5 rounded-l-[4px] px-2.5 text-[13px]`}>
          <Loader2 size={14} className="animate-spin" />
          Compiling
          <Codicon name="debug-stop" size={14} aria-label="Stop" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void c.compile()}
          title={`${main ? `Compile ${main}` : "Compile"} (${formatKeys(KEYS["compile.run"])})`}
          className={`${part} gap-1.5 rounded-l-[4px] px-2.5 text-[13px]`}
        >
          <Codicon name="play" size={14} />
          <span className="max-w-40 truncate">{main ? `Compile ${baseName(main)}` : "Compile"}</span>
        </button>
      )}
      <Menu
        trigger={({ open, toggle }) => (
          <button
            type="button"
            aria-label="Compile settings"
            aria-haspopup="menu"
            aria-expanded={open}
            title={`${ENGINE_NAMES[engine]}, ${COMPILER_NAMES[c.compiler]}`}
            onClick={toggle}
            className={`${part} rounded-r-[4px] px-0.5`}
          >
            <Codicon name="chevron-down" size={14} />
          </button>
        )}
        items={items}
      />
    </div>
  );
}
