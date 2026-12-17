// Asked once per project, where it is first useful: may agents run Python
// programs in this project's environment?
import { useEffect, useState } from "react";
import { agentEnvApi, type EnvStatus } from "../../lib/agentEnvApi";
import { toast } from "../../ui";
import { errorText } from "./actions";

export function PythonPermission({ project }: { project: string }) {
  const [env, setEnv] = useState<EnvStatus | null>(null);
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    let live = true;
    agentEnvApi.status(project).then(
      (s) => {
        if (!live) return;
        setEnv(s);
        setAsked(!s.allowed && s.canCreate);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [project]);
  // Once allowed there is nothing to ask; Settings takes it back.
  if (!env || !asked) return null;
  const set = async (allowed: boolean) => {
    setEnv({ ...env, allowed });
    try {
      await agentEnvApi.allow(project, allowed);
    } catch (e) {
      setEnv({ ...env, allowed: !allowed });
      toast(errorText(e), "error");
    }
  };
  return (
    <label className="flex items-baseline gap-2 text-sm">
      <input type="checkbox" checked={env.allowed} onChange={(e) => void set(e.target.checked)} className="translate-y-0.5" />
      <span>
        Let agents run Python in this project
        <span className="block text-muted">
          For calculations and data. Programs work on a copy with the project's own packages, but they can reach your computer and the internet like any program you run.
        </span>
      </span>
    </label>
  );
}
