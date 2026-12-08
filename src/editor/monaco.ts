// One-time Monaco setup: worker, editor features, LaTeX/BibTeX languages,
// themes, and completions. Import `monaco` from here so the setup always
// runs first.
import * as monaco from "monaco-editor/editor";
import "monaco-editor/features/register.all";
// Markdown highlighting (register.all brings editor features, not languages).
import "monaco-editor/languages/definitions/markdown/register";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import { registerLatexCompletions } from "./completions";
import { bibtexConfig, bibtexTokens, latexConfig, latexTokens } from "./latexLanguage";
import { editorTheme } from "./themes";
import { attachMathHover } from "./mathHover";
import { attachWheelPassthrough } from "./wheelPassthrough";
import { registerCodeActions } from "./codeActions";
import { getEditorPrefs } from "../lib/editorPrefs";
import { LOOKS, type Look, type Theme } from "../lib/looks";
import { getLook, onThemeChange, resolvedTheme } from "../lib/theme";

self.MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

monaco.languages.register({ id: "latex", extensions: [".tex", ".ltx", ".sty", ".cls", ".tikz"], aliases: ["LaTeX"] });
monaco.languages.setLanguageConfiguration("latex", latexConfig);
monaco.languages.setMonarchTokensProvider("latex", latexTokens);

monaco.languages.register({ id: "bibtex", extensions: [".bib"], aliases: ["BibTeX"] });
monaco.languages.setLanguageConfiguration("bibtex", bibtexConfig);
monaco.languages.setMonarchTokensProvider("bibtex", bibtexTokens);

for (const [look] of LOOKS)
  for (const theme of ["dark", "light"] as const) monaco.editor.defineTheme(`texo-${look}-${theme}`, editorTheme(look, theme));

const completions = registerLatexCompletions();
// Quick fixes for compile markers (a close citation key, a missing package).
const codeActions = registerCodeActions();
// In development, drop the old providers when this module hot-reloads.
import.meta.hot?.dispose(() => {
  completions.dispose();
  codeActions.dispose();
});

// A rendered preview when the mouse rests on maths (Settings can turn it off),
// and a mouse wheel that scrolls the text even with a popup under the pointer.
const hovers = monaco.editor.onDidCreateEditor((ed) => {
  const hover = attachMathHover(ed, () => getEditorPrefs().mathHover);
  const wheel = attachWheelPassthrough(monaco, ed);
  ed.onDidDispose(() => {
    hover.dispose();
    wheel.dispose();
  });
});
import.meta.hot?.dispose(() => hovers.dispose());

const wear = (theme: Theme, look: Look) => monaco.editor.setTheme(`texo-${look}-${theme}`);
wear(resolvedTheme(), getLook());
const stopTheme = onThemeChange(wear);
import.meta.hot?.dispose(stopTheme);

export function languageFor(path: string): string {
  const lower = path.toLowerCase();
  if (/\.(tex|ltx|sty|cls|tikz|dtx)$/.test(lower)) return "latex";
  if (lower.endsWith(".bib")) return "bibtex";
  if (/\.(md|markdown)$/.test(lower)) return "markdown";
  return "plaintext";
}

export { monaco };
