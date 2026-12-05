import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { Codicon, Loader2, type CodiconName } from "./icons";
import { useApp } from "../store";
import { rowClass, SectionHeader } from "../workspace/views/ViewHeader";
import { SupportButton } from "./SupportDialog";

/** Asks for a new projects folder and switches to it (Settings uses it too). */
export async function changeProjectsRoot() {
  const picked = await openDialog({ directory: true, multiple: false, title: "Choose where new projects are saved" });
  if (typeof picked === "string") await useApp.getState().setProjectsRoot(picked);
}

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 1024 1024" aria-hidden="true">
      <rect x="64" y="64" width="896" height="896" rx="208" fill="#22265a" />
      <path d="M256 330 H768" stroke="#8b98ff" strokeWidth="104" strokeLinecap="round" />
      <path d="M512 330 V720" stroke="#fff" strokeWidth="104" strokeLinecap="round" />
      <path d="M400 640 C460 600 564 600 624 640" stroke="#8b98ff" strokeWidth="36" strokeLinecap="round" fill="none" />
    </svg>
  );
}

function useEngineName(): string | null {
  const engine = useApp((s) => s.engine);
  if (!engine) return null;
  if (engine.bundled) return "Tectonic (built in)";
  return engine.compiler === "tectonic" ? "Tectonic" : (engine.distribution ?? "No LaTeX found");
}

/** Which LaTeX compiles, for the status bar. */
export function EngineState() {
  const name = useEngineName();
  const compiler = useApp((s) => s.engine?.compiler);
  const setup = useApp((s) => s.engineSetup);
  if (!name) return null;
  return (
    <span className="flex items-center gap-1" title="The LaTeX that compiles your projects">
      {setup.running ? (
        <Loader2 size={14} className="animate-spin" />
      ) : setup.error || !compiler ? (
        <Codicon name="warning" size={14} className="text-warning" />
      ) : (
        <Codicon name="check" size={14} />
      )}
      {setup.running ? "Setting up LaTeX" : setup.error ? "LaTeX isn't set up" : name}
    </span>
  );
}

/** The built-in engine's first-run setup, while it runs or after it failed. */
function EngineSetup() {
  const setup = useApp((s) => s.engineSetup);
  const retry = useApp((s) => s.checkEngine);
  if (!setup.running && !setup.error) return null;
  return (
    <section className="mt-2.5">
      <SectionHeader title="LaTeX setup" open className="border-t border-border" />
      <div className="px-5 py-1 text-xs">
        {setup.running ? (
          <>
            <p>Downloading the common LaTeX packages. This happens once and is about 90 MB.</p>
            <p className="mt-1 truncate font-mono text-[11px] text-muted" title={setup.line}>
              {setup.line}
            </p>
          </>
        ) : (
          <>
            <p className="break-words">{setup.error}</p>
            <button type="button" onClick={() => void retry()} className="mt-1 text-accent hover:underline">
              Try again
            </button>
          </>
        )}
      </div>
    </section>
  );
}

/** A way to begin, listed under Start. */
export interface StartAction {
  label: string;
  icon: CodiconName;
  keys?: string;
  hint?: string;
  onSelect: () => void;
}

/** The start page's side bar: ways to begin, and where new projects go. */
export function Sidebar({ start }: { start: StartAction[] }) {
  const root = useApp((s) => s.settings?.projectsRoot);
  return (
    <aside aria-label="Start" className="flex w-[272px] shrink-0 flex-col border-r border-border bg-surface">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <h2 className="flex h-[35px] items-center px-5 text-[13px]">Start</h2>
        <ul>
          {start.map(({ label, icon, keys, hint, onSelect }) => (
            <li key={label}>
              <button type="button" onClick={onSelect} title={hint} className={`${rowClass} gap-1.5 pr-3 pl-5`}>
                <Codicon name={icon} className="text-muted" />
                <span className="min-w-0 flex-1 truncate">{label}</span>
                {keys && <span className="shrink-0 text-xs text-muted">{keys}</span>}
              </button>
            </li>
          ))}
        </ul>
        <section className="mt-2.5">
          <SectionHeader title="Projects folder" open className="border-t border-border" />
          <div className="flex items-baseline gap-2 pr-3 pl-5 leading-[22px]">
            <span className="min-w-0 flex-1 truncate text-muted" title={root}>
              {root ?? "…"}
            </span>
            <button type="button" aria-label="Change the projects folder" onClick={() => void changeProjectsRoot()} className="shrink-0 text-accent hover:underline">
              Change…
            </button>
          </div>
        </section>
        <EngineSetup />
      </div>
      <div className="border-t border-border px-5 py-2.5">
        <SupportButton />
      </div>
    </aside>
  );
}
