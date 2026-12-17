// Bindings for src-tauri/src/agents/env_commands.rs: what runs the agents
// (Pi and Node.js), and the project's own Python environment.
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface EngineStatus {
  /** Pi runs the agents. */
  ready: boolean;
  version: string | null;
  nodeVersion: string | null;
  /** Pi is here, but there is no Node.js to run it. */
  needsNode: boolean;
  /** Texo can download Node.js for this computer. */
  canInstallNode: boolean;
  pythonVersion: string | null;
  canInstallPython: boolean;
}

export interface PythonPackage {
  name: string;
  version: string;
}

export interface EnvStatus {
  /** The environment exists. */
  ready: boolean;
  /** The Python it uses, or would use. */
  python: string | null;
  path: string | null;
  /** There is a Python to make one with. */
  canCreate: boolean;
  /** Agents may run programs in this project. */
  allowed: boolean;
  packages: PythonPackage[];
}

export type Kit = "node" | "python";

export interface KitProgress {
  kit: Kit;
  received: number;
  total: number | null;
  unpacking: boolean;
}

export const agentEnvApi = {
  engine: () => invoke<EngineStatus>("agent_engine_status"),
  installKit: (kit: Kit) => invoke<void>("toolkit_install", { kit }),
  cancelKit: () => invoke<void>("toolkit_cancel"),
  onKitProgress: (cb: (p: KitProgress) => void): Promise<UnlistenFn> => listen<KitProgress>("toolkit-progress", (e) => cb(e.payload)),
  status: (project: string) => invoke<EnvStatus>("project_env_status", { project }),
  create: (project: string) => invoke<EnvStatus>("project_env_create", { project }),
  install: (project: string, packages: string[]) => invoke<EnvStatus>("project_env_install", { project, packages }),
  remove: (project: string) => invoke<EnvStatus>("project_env_remove", { project }),
  allow: (project: string, allowed: boolean) => invoke<void>("project_env_allow", { project, allowed }),
};

/** Roughly what each download weighs, said before it starts. */
export const KIT_SIZE: Record<Kit, string> = { node: "about 35 MB", python: "about 25 MB" };
export const KIT_NAME: Record<Kit, string> = { node: "Node.js", python: "Python" };

/** "12 of 35 MB", "Unpacking…". */
export function kitProgressText(p: KitProgress): string {
  if (p.unpacking) return "Checking and unpacking…";
  const mb = (n: number) => Math.round(n / 1_000_000);
  return p.total ? `${mb(p.received)} of ${mb(p.total)} MB` : `${mb(p.received)} MB`;
}

/** The package names in what was typed: "numpy, pandas>=2" or one per line. */
export function packageList(text: string): string[] {
  return (
    text
      .replace(/\s*([<>=!~]+)\s*/g, "$1")
      // A comma also joins the two ends of a version range: "pandas>=2,<3".
      .replace(/\s*,\s*(?=[<>=!~])/g, ",")
      .split(/[\s;]+|,(?![<>=!~])/)
      .filter(Boolean)
  );
}
