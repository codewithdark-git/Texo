// What the Settings page lists: its sections, every setting with the words
// the search box looks through, and the section names the rest of the app may
// ask for. No React, no stores and no Tauri, so it runs in tests.

export type SettingsScope = "all" | "project";

export const ALL_SECTIONS = [
  ["editor", "Editor"],
  ["appearance", "Appearance"],
  ["compile", "Compile"],
  ["agents", "Chat and agents"],
  ["models", "Models and keys"],
  ["papers", "Papers and web"],
  ["privacy", "Privacy"],
  ["about", "About"],
] as const;

export const PROJECT_SECTIONS = [
  ["project.general", "General"],
  ["project.compile", "Compile"],
  ["project.instructions", "Instructions"],
  ["project.agents", "Agents"],
  ["project.environment", "Environment"],
] as const;

export type AllSection = (typeof ALL_SECTIONS)[number][0];
export type ProjectSection = (typeof PROJECT_SECTIONS)[number][0];
export type SectionId = AllSection | ProjectSection;

export const sectionsOf = (scope: SettingsScope): readonly (readonly [SectionId, string])[] => (scope === "project" ? PROJECT_SECTIONS : ALL_SECTIONS);

const LABELS = new Map<SectionId, string>([...ALL_SECTIONS, ...PROJECT_SECTIONS]);
export const sectionLabel = (id: SectionId) => LABELS.get(id) ?? id;

export const scopeOf = (id: SectionId): SettingsScope => (id.startsWith("project.") ? "project" : "all");

/** Names other parts of the app, and 1.3, use for a section. */
const ALIASES: Record<string, SectionId> = {
  files: "editor",
  projects: "editor",
  ai: "models",
  web: "papers",
  memory: "project.instructions",
  project: "project.general",
  history: "project.general",
  environment: "project.environment",
  python: "project.environment",
  references: "project.general",
};

/** The section `openSettings(name)` means, or null for a name nobody knows. */
export function resolveSection(name: string): SectionId | null {
  if (LABELS.has(name as SectionId)) return name as SectionId;
  return Object.hasOwn(ALIASES, name) ? ALIASES[name] : null;
}

interface SettingInfo {
  section: SectionId;
  title: string;
  help?: string;
  /** More words that should find it. */
  words?: string;
}

const define = <T extends Record<string, SettingInfo>>(settings: T): { [K in keyof T]: SettingInfo } => settings;

/** Every setting, in the order its section shows it. */
export const SETTINGS = define({
  "editor.fontSize": { section: "editor", title: "Font size", help: "Size of the text in the code editor, in pixels.", words: "zoom text bigger smaller" },
  "editor.wordWrap": { section: "editor", title: "Word wrap", help: "Wrap long lines at the edge of the editor (Alt+Z).", words: "line scroll" },
  "editor.texMode": { section: "editor", title: "Open LaTeX files in", help: "Mode used when you open a .tex file.", words: "code visual" },
  "editor.mdMode": { section: "editor", title: "Open Markdown files in", help: "Mode used when you open a .md file.", words: "code visual" },
  "editor.mathHover": { section: "editor", title: "Formula preview", help: "Show the rendered formula when the pointer rests on maths.", words: "hover math equation" },
  "editor.liveMath": { section: "editor", title: "Draw the formula you edit", help: "Show a displayed formula under its lines in the code editor while the cursor is in it.", words: "live preview math equation inline" },
  "editor.comments": { section: "editor", title: "Comments in Visual mode", help: "Show LaTeX comments in Visual mode. They never appear in the PDF." },
  "editor.displayMath": { section: "editor", title: "New displayed formulas", help: "How Visual mode writes a formula on its own line.", words: "brackets equation math" },
  "editor.hidden": {
    section: "editor",
    title: "Hidden and build files",
    help: "Show dotfiles, .aux, .log, .synctex.gz and other files a compile leaves behind in the file list, the file search and the text search.",
    words: "artifacts explorer",
  },
  "editor.root": { section: "editor", title: "Projects folder", help: "Where new projects are saved.", words: "location path directory" },
  "editor.external": { section: "editor", title: "Projects in other folders", help: "Folders you opened from outside the projects folder.", words: "external path" },

  "appearance.look": { section: "appearance", title: "Look", help: "The colours, corners and letters of the whole app.", words: "theme color colour palette blackboard cyanotype bindery green blue red font" },
  "appearance.theme": { section: "appearance", title: "Light or dark", help: "Applies to the app, the editor and the window frame.", words: "color dark light system" },
  "appearance.motion": {
    section: "appearance",
    title: "Motion",
    help: "Reduced turns slides into quick fades. Match system follows your computer's setting.",
    words: "animation accessibility",
  },

  "compile.auto": { section: "compile", title: "Compile after saving", help: "Compile the project each time a file is saved.", words: "automatic auto build" },
  "compile.compiler": { section: "compile", title: "Compiler", help: "The tool that runs LaTeX. Automatic picks one for you.", words: "latexmk tectonic engine" },
  "compile.tools": { section: "compile", title: "Detected tools", help: "The LaTeX programs found on this computer.", words: "texlive miktex pdflatex xelatex lualatex bibtex biber perl" },

  "agents.enabled": {
    section: "agents",
    title: "Chat and agents",
    help: "Turn on the chat, the background agents, and Explain and fix. They use AI, and their answers can be wrong. Nothing is sent until you start something, and you review every change before it is written.",
    words: "ai helper on off disable",
  },
  "agents.profiles": {
    section: "agents",
    title: "Agent profiles",
    help: "A profile is an agent set up your way: its instructions, model and tools. Your own profiles show when you type / in the chat and when you start a task.",
    words: "instructions tools reviewer fixer steps apply automatically",
  },
  "agents.models": { section: "agents", title: "Model for each job", help: "Used by every profile that doesn't pick its own model.", words: "default fallback think vision pictures review" },
  "agents.engine": {
    section: "agents",
    title: "Agent engine",
    help: "The program that runs the steps of a background task. Your key stays in Texo, which sends the requests to the AI provider itself.",
    words: "pi node nodejs javascript download runtime",
  },
  "agents.parallel": { section: "agents", title: "Agents working at the same time", help: "More runs wait in a queue and start in order.", words: "parallel queue limit" },
  "agents.notify": {
    section: "agents",
    title: "Notify me when a background task finishes or needs me",
    help: "Shows a Windows notification with the task's name while Texo isn't the window in front. Nothing from your paper is in it.",
    words: "notification alert toast sound done",
  },

  "models.provider": {
    section: "models",
    title: "Provider",
    help: "The AI service that answers. You bring your own key; NVIDIA's is free.",
    words: "nvidia openrouter groq gemini anthropic claude ollama custom",
  },
  "models.server": { section: "models", title: "Server address", help: "For the custom provider: any server that speaks the OpenAI chat API.", words: "url ollama lm studio local custom" },
  "models.key": { section: "models", title: "API key", help: "Texo keeps the key in your system's password store and never shows it again.", words: "token secret password" },
  "models.model": { section: "models", title: "Model", help: "The model that answers, unless a job or a profile picks its own." },
  "models.test": { section: "models", title: "Test connection", help: "Checks the key and the address. Sends nothing from your project." },

  "papers.sources": { section: "papers", title: "Paper sources", help: "Where Texo looks when you or an agent search for papers.", words: "semantic scholar crossref arxiv openalex search" },
  "papers.openSources": {
    section: "papers",
    title: "Datasets and other open sources",
    help: "Where agents look for data and general answers. None of these needs an account or a key.",
    words: "hugging face zenodo openml datacite figshare wikipedia github stack exchange hacker news data web search",
  },
  "papers.openalex": { section: "papers", title: "OpenAlex key (optional)", help: "Adds OpenAlex to the paper search. The key is free.", words: "api key" },
  "papers.semanticScholar": {
    section: "papers",
    title: "Semantic Scholar key (optional)",
    help: "Raises Semantic Scholar's limits, so searches are busy less often.",
    words: "api key",
  },
  "papers.tavily": { section: "papers", title: "Tavily key (optional)", help: "Lets agents search the web. A free plan is available.", words: "api key" },
  "papers.brave": { section: "papers", title: "Brave Search key (optional)", help: "Lets agents search the web. A free plan is available.", words: "api key" },
  "papers.searxng": { section: "papers", title: "SearXNG address (optional)", help: "Your own SearXNG search server, for web search without a key.", words: "url" },
  "papers.webSearch": { section: "papers", title: "Web search uses", help: "Which of the searches you set up the agents use.", words: "provider" },
  "papers.contact": {
    section: "papers",
    title: "Contact e-mail for Crossref (optional)",
    help: "Crossref answers faster when a request includes a contact address. It is only sent to Crossref.",
    words: "mail address",
  },

  "privacy.sent": {
    section: "privacy",
    title: "What gets sent, and to whom",
    help: "Nothing is sent until you start something yourself.",
    words: "data ai provider security keys files",
  },
  "privacy.notice": { section: "privacy", title: "Privacy notice", help: "Texo shows a short notice before the first request to each AI provider.", words: "reset again consent" },

  "about.texo": { section: "about", title: "Texo", words: "version licence license engine icons fonts phosphor notices" },
  "about.support": { section: "about", title: "Support Texo", help: "Texo is free and has no ads. Contributions pay for its development.", words: "donate sponsor fund" },

  "project.name": { section: "project.general", title: "Name", words: "folder path location" },
  "project.main": {
    section: "project.general",
    title: "Main document",
    help: "The file Texo compiles. Files that start a document with \\documentclass are listed.",
    words: "root tex",
  },
  "project.history": { section: "project.general", title: "History", help: "Save versions as you work, so you can compare and restore them.", words: "git versions backup" },
  "project.bib": {
    section: "project.general",
    title: "Bibliography files",
    help: "The .bib files this project uses. Their entries are linked to your paper library.",
    words: "references scan citations",
  },
  "project.engine": { section: "project.compile", title: "Engine", help: "XeLaTeX and LuaLaTeX handle system fonts and Unicode best.", words: "pdflatex xelatex lualatex" },
  "project.compiler": { section: "project.compile", title: "Compiler and compile after saving", help: "These are the same for every project.", words: "automatic" },
  "project.memory": {
    section: "project.instructions",
    title: "Notes for the chat and agents",
    help: "Read before every run and chat, such as “we use British spelling” or “never change the abstract”. Agents add to them when you ask them to remember something.",
    words: "memory instructions remember",
  },
  "project.profiles": {
    section: "project.agents",
    title: "Agent profiles in this project",
    help: "What you save here applies to this project only. It is used in place of the profile for all projects.",
    words: "instructions tools model reviewer",
  },
  "environment.allow": {
    section: "project.environment",
    title: "Programs run by agents",
    help: "Let agents write and run Python programs for this project, and install packages into its environment. They use it for calculations, statistics and data.",
    words: "python code run permission allow sandbox",
  },
  "environment.python": {
    section: "project.environment",
    title: "Python environment",
    help: "Every project has its own, so packages for one paper never disturb another. It is kept in Texo's data folder, not in the project.",
    words: "venv virtual interpreter download",
  },
  "environment.packages": {
    section: "project.environment",
    title: "Packages",
    help: "Installed from the Python Package Index (pypi.org) into this project's environment.",
    words: "pip pypi numpy pandas install",
  },
});

export type SettingId = keyof typeof SETTINGS;

/** Lower case, with curly quotes and accents flattened, so typing plainly finds everything. */
const plain = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .toLowerCase();

const HAYSTACK = new Map<SettingId, string>(
  (Object.keys(SETTINGS) as SettingId[]).map((id) => {
    const s = SETTINGS[id];
    return [id, plain([s.title, s.help ?? "", s.words ?? "", sectionLabel(s.section)].join(" "))];
  }),
);

/** The settings of a scope that contain every word typed; null when nothing is typed. */
export function findSettings(query: string, scope: SettingsScope): Set<SettingId> | null {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const found = new Set<SettingId>();
  for (const [id, text] of HAYSTACK) {
    if (scopeOf(SETTINGS[id].section) === scope && words.every((w) => text.includes(w))) found.add(id);
  }
  return found;
}

/** How many of the settings found each section holds, for the sections that have any. */
export function countBySection(found: Set<SettingId>): Map<SectionId, number> {
  const counts = new Map<SectionId, number>();
  for (const id of found) {
    const section = SETTINGS[id].section;
    counts.set(section, (counts.get(section) ?? 0) + 1);
  }
  return counts;
}
