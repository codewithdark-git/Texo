// Settings: Editor, Appearance and Compile. Every change applies at once.
import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "../components/icons";
import { Button } from "../components/Dialog";
import { changeProjectsRoot } from "../components/Sidebar";
import { api, errorText, type Compiler, type Toolchains } from "../lib/api";
import { getEditorPrefs, onEditorPrefs, setEditorPrefs, type EditorPrefs } from "../lib/editorPrefs";
import { getShowHidden, setShowHidden } from "../lib/hiddenFiles";
import { getMotionPref, setMotionPref, type MotionPref } from "../lib/motion";
import { getThemePref, onThemeChange, setThemePref, type ThemePref } from "../lib/theme";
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

export function AppearanceSettings() {
  const [pref, setPref] = useState<ThemePref>(getThemePref);
  const [motion, setMotion] = useState<MotionPref>(getMotionPref);
  useEffect(() => onThemeChange(() => setPref(getThemePref())), []);
  return (
    <>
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
