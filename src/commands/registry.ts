// Every action the menus, the palette and the keyboard can start. The parts of
// the app that own an action register it while they are on screen.

import { useSyncExternalStore } from "react";
import { toast } from "../ui";
import { matchesKey, type KeyPress } from "./keys";

export { formatAllKeys, formatKeys, isWritingTarget, matchesKey } from "./keys";

export interface Command {
  /** Dotted and stable, such as "view.explorer"; recent commands are remembered by it. */
  id: string;
  title: string;
  /** Shown before the title in the palette: "View: Show Explorer". */
  category?: string;
  /** "Ctrl+Shift+P", or several as "Ctrl+Shift+P / F1". */
  keys?: string;
  /** Whether it can run right now; left out, it always can. */
  when?: () => boolean;
  run: () => void | Promise<void>;
}

let commands: readonly Command[] = [];
const listeners = new Set<() => void>();

function publish(next: readonly Command[]) {
  commands = next;
  for (const listener of listeners) listener();
}

/** Adds commands; the function returned takes them out again. An id that is taken throws in tests and is skipped in the app. */
export function registerCommands(list: readonly Command[]): () => void {
  const added: Command[] = [];
  const ids = new Set(commands.map((c) => c.id));
  for (const command of list) {
    if (ids.has(command.id)) {
      const message = `Command "${command.id}" is already registered`;
      if (import.meta.env.MODE === "test") throw new Error(message);
      console.error(message);
      continue;
    }
    ids.add(command.id);
    added.push(command);
  }
  if (added.length > 0) publish([...commands, ...added]);
  return () => {
    if (commands.some((c) => added.includes(c))) publish(commands.filter((c) => !added.includes(c)));
  };
}

/** Every registered command, in the order they were added. */
export function allCommands(): readonly Command[] {
  return commands;
}

export function canRun(command: Command): boolean {
  return command.when?.() ?? true;
}

/** Runs a command and says whether it started: false for an unknown one, or one that can't run now. */
export function runCommand(id: string): boolean {
  const command = commands.find((c) => c.id === id);
  if (!command || !canRun(command)) return false;
  const failed = (e: unknown) => toast(`${command.title} didn't work: ${e instanceof Error ? e.message : String(e)}`, "error");
  try {
    void Promise.resolve(command.run()).catch(failed);
  } catch (e) {
    failed(e);
  }
  return true;
}

/** The command a key press starts, if it can run now. Nothing for a key an editor has already used. */
export function commandForKey(e: KeyPress & { defaultPrevented?: boolean }): Command | undefined {
  if (e.defaultPrevented) return undefined;
  return commands.find((c) => c.keys !== undefined && matchesKey(e, c.keys) && canRun(c));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Every registered command, kept up to date. `when` is for the moment of use, so check `canRun` as a menu opens. */
export function useCommands(): readonly Command[] {
  return useSyncExternalStore(subscribe, allCommands, allCommands);
}
