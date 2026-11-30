// Settings without a project open: the Settings page in a dialog that fills the
// window. With one open, it is an editor tab instead (see `openSettings` in ui.ts).
import { lazy, Suspense } from "react";
import { X } from "./icons";
import { Modal } from "./Dialog";

// The page brings the workspace's stores and with them the editor (several MB), so it loads when first opened.
const SettingsPage = lazy(() => import("../settings/SettingsPage").then((m) => ({ default: m.SettingsPage })));

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Settings" onClose={onClose} extraWide>
      <button
        type="button"
        aria-label="Close settings"
        onClick={onClose}
        className="float-right -mt-[34px] grid size-[22px] place-items-center rounded-sm text-muted hover:bg-surface-2 hover:text-text"
      >
        <X size={16} />
      </button>
      {/* As tall as the window allows: its height less the dialog's margins, border, padding and title. */}
      <div className="-mx-4 -mb-4 flex h-[calc(100vh-82px)] flex-col border-t border-border">
        <Suspense fallback={<p className="p-4 text-[13px] text-muted">Loading…</p>}>
          <SettingsPage project={null} />
        </Suspense>
      </div>
    </Modal>
  );
}
