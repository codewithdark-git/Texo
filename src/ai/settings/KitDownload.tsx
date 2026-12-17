// "Download Node.js" / "Download Python": a button that says how big it is,
// then how far it got, with Cancel. Cut off, the next try goes on from there.
import { useEffect, useState } from "react";
import { Button } from "../../components/Dialog";
import { ProgressBar } from "../../components/ui/ProgressBar";
import { agentEnvApi, KIT_NAME, KIT_SIZE, kitProgressText, type Kit, type KitProgress } from "../../lib/agentEnvApi";
import { errorText } from "../../lib/api";

export function KitDownload({ kit, onDone }: { kit: Kit; onDone: () => void }) {
  const [progress, setProgress] = useState<KitProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const off = agentEnvApi.onKitProgress((p) => p.kit === kit && setProgress(p));
    return () => void off.then((f) => f()).catch(() => {});
  }, [kit]);
  const start = async () => {
    setBusy(true);
    setError(null);
    setProgress(null);
    try {
      await agentEnvApi.installKit(kit);
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  if (busy)
    return (
      <div className="flex max-w-[420px] items-center gap-3">
        <div className="min-w-0 flex-1">
          <ProgressBar value={progress?.total ? progress.received / progress.total : undefined} label={`Downloading ${KIT_NAME[kit]}`} />
          <p className="mt-1 text-xs text-muted tabular-nums">{progress ? kitProgressText(progress) : "Connecting…"}</p>
        </div>
        <Button onClick={() => void agentEnvApi.cancelKit()} disabled={progress?.unpacking}>
          Cancel
        </Button>
      </div>
    );
  return (
    <div>
      <Button onClick={() => void start()}>
        Download {KIT_NAME[kit]} ({KIT_SIZE[kit]})
      </Button>
      {error && (
        <p role="alert" className="mt-1.5 text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
