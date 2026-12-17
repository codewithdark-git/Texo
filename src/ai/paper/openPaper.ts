// Opens the "Write a paper" page: now, or (from the first page) as soon as
// the project that is being made is open and its tabs are back.

import { useAiTabs } from "../tabs/aiTabsStore";
import { usePaper } from "./paperStore";

let wanted = false;

/** Opens the page in its editor tab, or brings that tab forward. */
export function openPaperTab() {
  useAiTabs.getState().open("paper");
}

/** Opens the page on one paper. */
export function openPaperRun(project: string, runId: string) {
  usePaper.getState().load(project);
  usePaper.getState().show(runId);
  openPaperTab();
}

/** The next project to open shows the page. */
export function wantPaperPage(on: boolean) {
  wanted = on;
}

export const paperPageWanted = () => wanted;

/** The workspace's tabs are back: opens the page if it was asked for. */
export function openWantedPaper() {
  if (!wanted) return;
  wanted = false;
  openPaperTab();
}
