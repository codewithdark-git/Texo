// This project > General and Compile. These only draw what they are given, so
// they render in tests; useProjectSettings.ts reads the stores for them.
// Every change applies at once.
import { useId, type ReactNode } from "react";
import { GitBranch, Loader2, RefreshCw } from "../components/icons";
import { Button } from "../components/Dialog";
import { Toggle } from "../components/settingsControls";
import type { Engine } from "../lib/api";
import type { HistoryStatus } from "../lib/historyApi";
import type { LibraryStatus } from "../lib/libraryApi";
import { ENGINES, historyLine, libraryState, mainDocOptions } from "../project/projectSettingsLogic";
import { useUi } from "../ui";
import { fieldClass, SelectSetting, Setting } from "./Setting";
import { SETTINGS } from "./settingsLogic";

/** What the General section shows, and what it can change. */
export interface ProjectGeneralModel {
  name: string;
  /** The project folder on disk. */
  path: string;
  /** Opened from a folder outside the projects folder. */
  external: boolean;

  mainDocument: string | null;
  /** `.tex` files with `\documentclass`; null while they are being read. */
  mainCandidates: string[] | null;
  setMainDocument: (path: string) => void;

  /** null while loading. */
  history: HistoryStatus | null;
  /** Why the history status couldn't be read; shown instead of "Checking…". */
  historyError: string | null;
  setHistoryEnabled: (on: boolean) => void;
  keepHistoryOutOfGit: () => void;

  /** The `.bib` files the library reads; null while loading. */
  bibFiles: string[] | null;
  /** null while loading, "error" when the status itself failed. */
  library: LibraryStatus | null | "error";
  rescanning: boolean;
  /** What the last re-scan found, in plain words. */
  lastScan: string | null;
  rescan: () => void;
}

function Waiting({ children }: { children: ReactNode }) {
  return (
    <span className="flex min-h-[30px] items-center gap-1.5 text-muted">
      <Loader2 size={16} className="animate-spin" /> {children}
    </span>
  );
}

export function ProjectGeneral({ model: m }: { model: ProjectGeneralModel }) {
  return (
    <>
      <Setting id="project.name" help={m.external ? "Rename it in the projects list. The folder keeps its name." : "Rename it in the projects list."}>
        <div className="truncate" title={m.name}>
          {m.name}
        </div>
        <div className="truncate font-mono text-xs leading-[18px] text-muted" title={m.path}>
          {m.path}
        </div>
      </Setting>
      <MainDocument m={m} />
      <History m={m} />
      <Bibliography m={m} />
    </>
  );
}

function MainDocument({ m }: { m: ProjectGeneralModel }) {
  const field = useId();
  const options = m.mainCandidates ? mainDocOptions(m.mainCandidates, m.mainDocument) : null;
  return (
    <Setting id="project.main" htmlFor={options?.length ? field : undefined}>
      {options === null ? (
        <Waiting>Looking…</Waiting>
      ) : options.length === 0 ? (
        <span className="text-muted">None found.</span>
      ) : (
        <select id={field} className={fieldClass} value={m.mainDocument ?? ""} onChange={(e) => e.target.value && m.setMainDocument(e.target.value)}>
          {!m.mainDocument && <option value="">Choose a file</option>}
          {options.map((p) => (
            <option key={p} value={p}>
              {p}
              {m.mainCandidates && !m.mainCandidates.includes(p) ? " (no \\documentclass)" : ""}
            </option>
          ))}
        </select>
      )}
    </Setting>
  );
}

function History({ m }: { m: ProjectGeneralModel }) {
  const line = historyLine(m.history, m.historyError);
  return (
    <Setting id="project.history" help={null}>
      <label className="flex items-start gap-2 leading-[1.4]">
        <Toggle label="Keep a history of this project" checked={m.history?.enabled ?? false} onChange={m.setHistoryEnabled} />
        <span>{SETTINGS["project.history"].help}</span>
      </label>
      <p aria-live="polite" className={`mt-1.5 ${line.tone === "warning" ? "text-warning" : "text-muted"}`}>
        {line.text}
      </p>
      {m.history?.offerGitExclude && (
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="flex min-w-0 flex-[1_1_280px] items-start gap-1.5 leading-[1.4]">
            <GitBranch size={16} className="mt-px shrink-0 text-muted" />
            <span>
              This project is a git repository. Texo can add <span className="font-mono text-xs">.texo/</span> to{" "}
              <span className="font-mono text-xs">.git/info/exclude</span> so git ignores its files.
            </span>
          </span>
          <Button className="shrink-0" onClick={m.keepHistoryOutOfGit}>
            Keep history out of git
          </Button>
        </div>
      )}
    </Setting>
  );
}

function Bibliography({ m }: { m: ProjectGeneralModel }) {
  const lib = libraryState(m.library);
  return (
    <Setting
      id="project.bib"
      action={
        <Button
          variant="ghost"
          className="-my-1"
          title="Read the .bib files again and update which papers this project cites"
          onClick={m.rescan}
          disabled={!lib.ready || m.rescanning}
        >
          <RefreshCw size={14} className={m.rescanning ? "animate-spin" : ""} /> {m.rescanning ? "Scanning…" : "Scan again"}
        </Button>
      }
    >
      {m.bibFiles === null ? (
        <Waiting>Looking for .bib files…</Waiting>
      ) : m.bibFiles.length === 0 ? (
        <span className="text-muted">No .bib files in this project yet.</span>
      ) : (
        <ul aria-label="Bibliography files" className="max-h-40 overflow-auto font-mono text-xs">
          {m.bibFiles.map((f) => (
            <li key={f} className="truncate py-0.5" title={f}>
              {f}
            </li>
          ))}
        </ul>
      )}
      <p aria-live="polite" className="mt-1 text-muted empty:hidden">
        {m.lastScan ?? ""}
      </p>
      {lib.note && (
        <p role="status" className="mt-1.5 text-warning">
          {lib.note}
        </p>
      )}
    </Setting>
  );
}

export function ProjectCompile({ engine, setEngine }: { engine: Engine; setEngine: (engine: Engine) => void }) {
  return (
    <>
      <SelectSetting id="project.engine" value={engine} options={ENGINES} onChange={setEngine} />
      <Setting id="project.compiler">
        <Button onClick={() => useUi.getState().openSettings("compile")}>Compile settings for all projects</Button>
      </Setting>
    </>
  );
}
