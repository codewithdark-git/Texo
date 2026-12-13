// The commands picked last in the palette, newest first, remembered across sessions.

export const RECENT_KEY = "texo.commands.recent";
const LIMIT = 20;

export function recentCommands(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string").slice(0, LIMIT) : [];
  } catch {
    return [];
  }
}

/** Call when a command is picked in the palette. */
export function rememberCommand(id: string) {
  const next = [id, ...recentCommands().filter((other) => other !== id)].slice(0, LIMIT);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Not remembered, then.
  }
}
