// This project > Environment: the project's own Python, the packages in it,
// and whether agents may run programs there.
import { useEffect, useRef, useState } from "react";
import { Loader2 } from "../../components/icons";
import { Button } from "../../components/Dialog";
import { Input } from "../../components/ui/Input";
import { agentEnvApi, packageList, type EnvStatus } from "../../lib/agentEnvApi";
import { errorText } from "../../lib/api";
import { Facts, Setting, ToggleSetting } from "../../settings/Setting";
import { InlineConfirm } from "./InlineConfirm";
import { KitDownload } from "./KitDownload";

type Work = "create" | "install" | "remove" | "allow";
const WORK_TEXT: Record<Work, string> = {
  create: "Making the environment. This can take a minute.",
  install: "Installing. Large packages can take some minutes.",
  remove: "Removing the environment…",
  allow: "Saving…",
};

export function EnvironmentSettings({ project }: { project: string }) {
  const [status, setStatus] = useState<EnvStatus | null>(null);
  const [work, setWork] = useState<Work | null>(null);
  const [error, setError] = useState<{ at: Work | "load"; text: string } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [names, setNames] = useState("");
  const here = useRef(project);
  here.current = project;

  const load = () => {
    agentEnvApi.status(project).then(
      (s) => here.current === project && setStatus(s),
      (e) => here.current === project && setError({ at: "load", text: errorText(e) }),
    );
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(load, [project]);

  const run = async (what: Work, request: () => Promise<EnvStatus>) => {
    setWork(what);
    setError(null);
    try {
      setStatus(await request());
      return true;
    } catch (e) {
      setError({ at: what, text: errorText(e) });
      return false;
    } finally {
      setWork(null);
    }
  };
  const allow = (on: boolean) =>
    void run("allow", async () => {
      await agentEnvApi.allow(project, on);
      return agentEnvApi.status(project);
    });
  const install = async () => {
    const list = packageList(names);
    if (list.length && (await run("install", () => agentEnvApi.install(project, list)))) setNames("");
  };
  const note = (at: Work) =>
    error?.at === at && (
      <p role="alert" className="mt-1.5 whitespace-pre-wrap text-danger">
        {error.text}
      </p>
    );
  const working = (at: Work) =>
    work === at && (
      <p role="status" className="mt-1.5 flex items-center gap-1.5 text-muted">
        <Loader2 size={14} className="animate-spin" /> {WORK_TEXT[at]}
      </p>
    );

  if (error?.at === "load") return <p className="py-3 text-sm text-danger">The environment couldn't be read: {error.text}</p>;
  if (!status)
    return (
      <p className="flex items-center gap-2 py-3 text-sm text-muted">
        <Loader2 size={16} className="animate-spin" /> Looking for Python…
      </p>
    );

  return (
    <>
      <ToggleSetting id="environment.allow" checked={status.allowed} onChange={allow}>
        <p className="mt-1.5 text-muted">
          These programs run with your rights on this computer, like any program you start: they aren't locked into the project. Texo never gives them your API keys, and
          what they make reaches the project only through changes you review.
        </p>
        {note("allow")}
      </ToggleSetting>

      <Setting id="environment.python">
        {status.ready ? (
          <>
            <Facts
              rows={[
                ["Python", status.python ?? "Unknown"],
                ["Folder", <span className="font-mono text-xs break-all select-text">{status.path}</span>],
              ]}
            />
            {removing ? (
              <InlineConfirm
                danger
                message="The environment and its packages will be deleted. The project's files stay, and Texo makes a new environment when one is needed."
                confirmLabel="Remove"
                onCancel={() => setRemoving(false)}
                onConfirm={() => {
                  setRemoving(false);
                  void run("remove", () => agentEnvApi.remove(project));
                }}
              />
            ) : (
              <Button className="mt-2.5" disabled={!!work} onClick={() => setRemoving(true)}>
                Remove environment
              </Button>
            )}
          </>
        ) : status.canCreate ? (
          <>
            <p className="mb-2">Not made yet. Texo makes it, with Python {status.python}, the first time an agent needs it.</p>
            <Button disabled={!!work} onClick={() => void run("create", () => agentEnvApi.create(project))}>
              Make it now
            </Button>
          </>
        ) : (
          <>
            <p className="mb-2">There is no Python 3.10 or newer on this computer. Texo can download one that only Texo uses.</p>
            <KitDownload kit="python" onDone={load} />
          </>
        )}
        {working("create")}
        {working("remove")}
        {note("create")}
        {note("remove")}
      </Setting>

      {(status.ready || status.canCreate) && (
        <Setting id="environment.packages">
          <form
            className="flex max-w-[460px] gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void install();
            }}
          >
            <Input aria-label="Packages to install" placeholder="numpy pandas" spellCheck={false} value={names} disabled={work === "install"} onChange={(e) => setNames(e.target.value)} />
            <Button type="submit" disabled={!!work || packageList(names).length === 0}>
              Install
            </Button>
          </form>
          {working("install")}
          {note("install")}
          {status.packages.length > 0 ? (
            <ul aria-label="Installed packages" className="mt-2.5 max-h-56 max-w-[460px] overflow-auto border-t border-border">
              {status.packages.map((p) => (
                <li key={p.name} className="flex justify-between gap-4 border-b border-border py-[3px] last:border-b-0">
                  <span className="truncate">{p.name}</span>
                  <span className="shrink-0 text-muted tabular-nums">{p.version}</span>
                </li>
              ))}
            </ul>
          ) : (
            status.ready && <p className="mt-2 text-muted">No packages yet.</p>
          )}
        </Setting>
      )}
    </>
  );
}
