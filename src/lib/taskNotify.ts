// The setting "Notify me when a background task finishes or needs me". On by default.
const KEY = "texo.notifyTasks";

export function getTaskNotify(): boolean {
  try {
    return localStorage.getItem(KEY) !== "false";
  } catch {
    return true;
  }
}

export function setTaskNotify(on: boolean) {
  try {
    if (on) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, "false");
  } catch {
    // Not important: it stays on.
  }
}
