// Settings: Editor, Appearance and Compile. Every change applies at once.
import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "../components/icons";
import { Button } from "../components/Dialog";
import { changeProjectsRoot } from "../components/Sidebar";
import { api, errorText, type Compiler, type Toolchains } from "../lib/api";
import { getEditorPrefs, onEditorPrefs, setEditorPrefs, type EditorPrefs } from "../lib/editorPrefs";
import { getShowHidden, setShowHidden } from "../lib/hiddenFiles";
import { getMotionPref, setMotionPref, type MotionPref } from "../lib/motion";
import { coloursOf, LOOKS, SHAPES, type Look } from "../lib/looks";
import { getLook, getThemePref, onThemeChange, resolvedTheme, setLook, setThemePref, type Theme, type ThemePref } from "../lib/theme";
import { useApp } from "../store";
import { toast } from "../ui";
import { useCompile } from "../workspace/compileStore";
import { Facts, NumberSetting, SelectSetting, Setting, ToggleSetting } from "./Setting";

const FONT_MIN = 9;
const FONT_MAX = 32;

const MODES = [
  ["code", "Code"],
  ["visual", "Visual"],
] as const;

export function EditorSettings() {
  const [prefs, setPrefs] = useState<EditorPrefs>(getEditorPrefs);
  const [hidden, setHidden] = useState(getShowHidden);
  const projects = useApp((s) => s.settings);
  useEffect(() => onEditorPrefs(setPrefs), []);
  useEffect(() => {
    void api.getSettings().then((s) => useApp.setState({ settings: s }), () => {});
  }, []);
  const set = (patch: Partial<EditorPrefs>) => setPrefs(setEditorPrefs(patch));
  const external = projects?.externalProjects ?? [];

  return (
    <>
      <NumberSetting id="editor.fontSize" value={prefs.fontSize} min={FONT_MIN} max={FONT_MAX} onChange={(fontSize) => set({ fontSize })}>
        <div className="mt-2 truncate font-mono leading-[1.4]" style={{ fontSize: prefs.fontSize }} aria-hidden="true">
          {"\\section{Results} $E = mc^2$"}
        </div>
      </NumberSetting>
      <ToggleSetting id="editor.wordWrap" checked={prefs.wordWrap} onChange={(wordWrap) => set({ wordWrap })} />
      <SelectSetting id="editor.texMode" value={prefs.defaultTexMode} options={MODES} onChange={(defaultTexMode) => set({ defaultTexMode })} />
      <SelectSetting id="editor.mdMode" value={prefs.defaultMdMode} options={MODES} onChange={(defaultMdMode) => set({ defaultMdMode })} />
      <ToggleSetting id="editor.mathHover" checked={prefs.mathHover} onChange={(mathHover) => set({ mathHover })} />
      <ToggleSetting id="editor.liveMath" checked={prefs.liveMath} onChange={(liveMath) => set({ liveMath })} />
      <ToggleSetting id="editor.comments" checked={prefs.visualShowComments} onChange={(visualShowComments) => set({ visualShowComments })} />
      <SelectSetting
        id="editor.displayMath"
        value={prefs.displayMath}
        options={[
          ["brackets", "\\[ \\]"],
          ["equation", "equation*"],
        ]}
        onChange={(displayMath) => set({ displayMath })}
      />
      <ToggleSetting
        id="editor.hidden"
        checked={hidden}
        onChange={(on) => {
          setHidden(on);
          setShowHidden(on);
        }}
      />
      <Setting id="editor.root">
        <div className="flex items-center gap-3">
          <span className="min-w-0 truncate font-mono text-xs" title={projects?.projectsRoot}>
            {projects?.projectsRoot ?? "…"}
          </span>
          <Button className="shrink-0" onClick={() => void changeProjectsRoot()}>
            Change…
          </Button>
        </div>
      </Setting>
      <Setting id="editor.external">
        {external.length === 0 ? (
          <span className="text-muted">None yet.</span>
        ) : (
          <ul className="max-h-40 overflow-auto font-mono text-xs">
            {external.map((path) => (
              <li key={path} className="truncate py-0.5" title={path}>
                {path}
              </li>
            ))}
          </ul>
        )}
      </Setting>
    </>
  );
}

/** The looks as small windows to pick from, each drawn in its own colours. */
function LookSetting() {
  const [look, set] = useState<Look>(getLook);
  const [theme, setTheme] = useState<Theme>(resolvedTheme);
  useEffect(
    () =>
      onThemeChange((t, l) => {
        setTheme(t);
        set(l);
      }),
    [],
  );
  return (
    <Setting id="appearance.look">
      <div role="radiogroup" aria-label="Look" className="grid max-w-xl grid-cols-[repeat(auto-fill,minmax(116px,1fr))] gap-3">
        {LOOKS.map(([id, name, hint]) => {
          const c = coloursOf(id, theme);
          const s = SHAPES[id];
          const line = (width: string, colour: string) => <span style={{ width, background: colour }} className="block h-1 rounded-full" />;
          return (
            <label key={id} title={hint} className="group cursor-pointer">
              <input type="radio" name="look" checked={look === id} onChange={() => setLook(id)} className="peer sr-only" />
              <span
                aria-hidden="true"
                style={{ background: c.surface }}
                className="flex h-[92px] overflow-hidden rounded-lg border border-border-strong transition-transform duration-[var(--dur-3)] ease-standard group-hover:-translate-y-0.5 peer-checked:outline-2 peer-checked:outline-offset-2 peer-checked:outline-accent"
              >
                <span style={{ background: c.top }} className="flex w-4 flex-col items-center gap-1.5 pt-2">
                  <span style={{ background: c.accent }} className="size-1.5 rounded-full" />
                  <span style={{ background: c["top-dim"] }} className="size-1.5 rounded-full" />
                  <span style={{ background: c["top-dim"] }} className="size-1.5 rounded-full" />
                </span>
                <span style={{ padding: s.gap }} className="flex min-w-0 flex-1 gap-1">
                  <span style={{ background: c.bg, borderRadius: `calc(${s["sheet-radius"]} / 2)`, boxShadow: c["shadow-sheet"] }} className="flex flex-1 flex-col gap-1.5 p-2">
                    {line("60%", c["code-structure"])}
                    {line("85%", c.text)}
                    {line("45%", c["code-reference"])}
                    {line("70%", c["code-math"])}
                    {line("35%", c["code-command"])}
                  </span>
                  <span style={{ background: c["pdf-bg"], borderRadius: `calc(${s["sheet-radius"]} / 2)` }} className="flex w-[38%] justify-center pt-2">
                    <span className="h-full w-[72%] bg-white" />
                  </span>
                </span>
              </span>
              <span style={{ fontFamily: s["ui-font"] }} className="mt-1.5 block text-sm text-strong">
                {name}
              </span>
              <span className="block text-xs text-muted">{hint}</span>
            </label>
          );
        })}
      </div>
    </Setting>
  );
}

export function AppearanceSettings() {
  const [pref, setPref] = useState<ThemePref>(getThemePref);
  const [motion, setMotion] = useState<MotionPref>(getMotionPref);
  useEffect(() => onThemeChange(() => setPref(getThemePref())), []);
  return (
    <>
      <LookSetting />
      <SelectSetting
        id="appearance.theme"
        value={pref}
        options={[
          ["system", "Match system"],
          ["light", "Light"],
          ["dark", "Dark"],
        ]}
        onChange={(v) => {
          setThemePref(v);
          setPref(v);
        }}
      />
      <SelectSetting
        id="appearance.motion"
        value={motion}
        options={[
          ["system", "Match system"],
          ["reduce", "Reduced"],
          ["full", "Full"],
        ]}
        onChange={(v) => {
          setMotionPref(v);
          setMotion(v);
        }}
      />
    </>
  );
}

const COMPILERS = [
  ["auto", "Automatic"],
  ["latexmk", "latexmk"],
  ["direct", "Engine directly"],
  ["tectonic", "Tectonic"],
] as const;

const TOOLS: [keyof Toolchains, string][] = [
  ["latexmk", "latexmk"],
  ["perl", "Perl"],
  ["pdflatex", "pdfLaTeX"],
  ["xelatex", "XeLaTeX"],
  ["lualatex", "LuaLaTeX"],
  ["bibtex", "BibTeX"],
  ["biber", "Biber"],
  ["makeindex", "MakeIndex"],
  ["tectonic", "Tectonic"],
];

export function CompileSettings() {
  const auto = useCompile((s) => s.auto);
  const setAuto = useCompile((s) => s.setAuto);
  const [compiler, setCompiler] = useState<Compiler | null>(useApp.getState().settings?.compiler ?? null);
  useEffect(() => {
    void api.getSettings().then((s) => setCompiler(s.compiler), () => {});
  }, []);

  const choose = async (value: Compiler) => {
    const before = compiler;
    setCompiler(value);
    try {
      const settings = await api.setCompiler(value);
      useApp.setState({ settings });
      useCompile.setState({ compiler: settings.compiler });
      void useApp.getState().checkEngine();
    } catch (err) {
      setCompiler(before);
      toast(errorText(err), "error");
    }
  };

  return (
    <>
      <ToggleSetting id="compile.auto" checked={auto} onChange={setAuto} />
      <SelectSetting id="compile.compiler" value={compiler ?? "auto"} disabled={!compiler} options={COMPILERS} onChange={(v) => void choose(v)} />
      <DetectedTools />
    </>
  );
}

function DetectedTools() {
  const [tools, setTools] = useState<Toolchains | null>(null);
  const [detecting, setDetecting] = useState(false);
  const detect = useCallback(async () => {
    setDetecting(true);
    try {
      setTools(await api.detectToolchains());
    } catch (err) {
      toast(errorText(err), "error");
    } finally {
      setDetecting(false);
    }
  }, []);
  useEffect(() => void detect(), [detect]);

  const found = (key: keyof Toolchains) => {
    if (!tools) return "…";
    const value = tools[key];
    if (typeof value !== "string") return <span className="text-muted">Not found</span>;
    if (key === "tectonic" && tools.tectonicBundled) return "Built in";
    return (
      <span className="block truncate font-mono text-xs leading-[18px]" title={value}>
        {value}
      </span>
    );
  };

  return (
    <Setting
      id="compile.tools"
      action={
        <Button variant="ghost" className="-my-1" onClick={() => void detect()} disabled={detecting}>
          <RefreshCw size={14} className={detecting ? "animate-spin" : ""} /> Look again
        </Button>
      }
    >
      <Facts rows={[...(tools?.distribution ? [["Distribution", tools.distribution] as [string, string]] : []), ...TOOLS.map(([key, name]) => [name, found(key)] as [string, ReturnType<typeof found>])]} />
    </Setting>
  );
}
