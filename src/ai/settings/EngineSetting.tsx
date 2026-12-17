// Settings > Chat and agents > Agent engine: whether background agents run on
// Pi, and the Node.js download when that is what is missing.
import { useCallback, useEffect, useState } from "react";
import { agentEnvApi, type EngineStatus } from "../../lib/agentEnvApi";
import { errorText } from "../../lib/api";
import { Setting } from "../../settings/Setting";
import { KitDownload } from "./KitDownload";

/** What runs the agents now, in a sentence or two. */
export function engineLine(s: EngineStatus): string {
  if (s.ready) return `Agents run on Pi ${s.version ?? ""}`.trimEnd() + `, with Node.js ${s.nodeVersion ?? ""}`.trimEnd() + ".";
  if (s.needsNode) return "Pi needs Node.js 22.19 or newer, which isn't on this computer. Until it is, the agent built into Texo does the work.";
  return "Pi isn't part of this copy of Texo, so the agent built into Texo does the work.";
}

export function EngineSetting() {
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    agentEnvApi.engine().then(setStatus, (e) => setError(errorText(e)));
  }, []);
  useEffect(load, [load]);
  return (
    <Setting id="agents.engine">
      {error ? <p className="text-danger">{error}</p> : <p aria-live="polite">{status ? engineLine(status) : "Checking…"}</p>}
      {status?.needsNode && (
        <div className="mt-2">
          {status.canInstallNode ? <KitDownload kit="node" onDone={load} /> : <p className="text-muted">Install it from nodejs.org, then open Settings again.</p>}
        </div>
      )}
    </Setting>
  );
}
