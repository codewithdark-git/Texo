import { HistoryPanel } from "../../history/HistoryPanel";

/** History in the side bar. */
export function HistoryView() {
  return (
    <section aria-label="History" className="flex h-full min-h-0 flex-col">
      <HistoryPanel />
    </section>
  );
}
