// This project > Instructions: the project's notes for the chat and agents
// (.texo/ai/memory.md). They are read before every run, and agents add to
// them ("remember …"). View, edit, save or clear them here.

import { useEffect, useState } from "react";
import { Loader2 } from "../../components/icons";
import { Button } from "../../components/Dialog";
import { ProgressBar } from "../../components/ui/ProgressBar";
import { textareaClass } from "../../components/ui/Input";
import { errorText } from "../../lib/api";
import { memoryApi, utf8Bytes, type MemoryInfo } from "../../lib/agentsApi";
import { Setting } from "../../settings/Setting";
import { SETTINGS } from "../../settings/settingsLogic";
import { useKept } from "../../settings/settingsStore";
import { toast, useUi } from "../../ui";
import { useAiSettings } from "../aiPrefs";
import { memorySizeText, memoryUsage } from "./agentSettingsLogic";
import { InlineConfirm } from "./InlineConfirm";

export function MemorySettings({ project }: { project: string }) {
  const enabled = useAiSettings((s) => s.settings.enabled);
  useEffect(() => void useAiSettings.getState().load(), []);
  return enabled ? (
    <Setting id="project.memory">
      <MemoryEditor key={project} project={project} />
    </Setting>
  ) : (
    <Setting id="project.memory" help="Chat and agents are turned off, so nothing reads them.">
      <Button onClick={() => useUi.getState().openSettings("agents")}>Chat and agents settings</Button>
    </Setting>
  );
}

function MemoryEditor({ project }: { project: string }) {
  const [info, setInfo] = useState<MemoryInfo | null>(null);
  // Text not saved yet, kept while another tab is in front.
  const [edited, setEdited] = useKept<string>(`memory:${project}`);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    let live = true;
    memoryApi.get(project).then(
      (m) => live && setInfo(m),
      (err) => live && setError(errorText(err)),
    );
    return () => {
      live = false;
    };
  }, [project]);

  if (error) return <p className="text-danger">The notes couldn't be loaded: {error}</p>;
  if (!info)
    return (
      <p className="flex items-center gap-2 text-muted">
        <Loader2 size={16} className="animate-spin" /> Loading…
      </p>
    );

  const text = edited ?? info.text;
  const usage = memoryUsage(utf8Bytes(text), info.maxBytes);
  const changed = text !== info.text;

  const change = async (request: () => Promise<MemoryInfo>, done: string) => {
    if (busy) return;
    setBusy(true);
    try {
      setInfo(await request());
      setEdited(null);
      toast(done, "success");
    } catch (err) {
      toast(errorText(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <textarea
        aria-label={SETTINGS["project.memory"].title}
        className={`${textareaClass} block h-56 font-mono text-xs`}
        spellCheck={false}
        value={text}
        placeholder="Nothing here yet."
        disabled={busy}
        onChange={(e) => setEdited(e.target.value === info.text ? null : e.target.value)}
      />
      <div className="mt-2 flex items-center gap-3">
        <ProgressBar label="Space used" value={usage.bytes} max={usage.max} tone={usage.over ? "bg-danger" : "bg-accent"} className="max-w-28" />
        <span className={`text-xs ${usage.over ? "text-danger" : "text-muted"}`}>
          {memorySizeText(usage)}
          {usage.over ? ". Shorten it to save." : ""}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => void change(() => memoryApi.set(project, text), "Notes saved.")} disabled={busy || !changed || usage.over}>
          Save
        </Button>
        {changed && (
          <Button onClick={() => setEdited(null)} disabled={busy}>
            Undo changes
          </Button>
        )}
        <Button variant="ghost" onClick={() => setConfirmClear(true)} disabled={busy || (!info.text && !text)}>
          Clear…
        </Button>
      </div>
      {confirmClear && (
        <InlineConfirm
          message="Clear the notes? Everything written here, and everything the agents remembered for this project, is deleted."
          confirmLabel="Clear notes"
          danger
          onConfirm={() => {
            setConfirmClear(false);
            void change(() => memoryApi.clear(project), "Notes cleared.");
          }}
          onCancel={() => setConfirmClear(false)}
        />
      )}
      <p className="mt-3 text-muted">
        Kept in the project, in <span className="font-mono text-xs">.texo/ai/memory.md</span>, and sent to your AI provider with each run and chat. When it
        gets full, the oldest notes are dropped to make room for new ones.
      </p>
    </>
  );
}
