import { useEffect } from "react";
import { matchesKey } from "../commands/keys";
import { KEYS, shortcutGroups } from "../commands/shortcuts";
import { AboutFacts, AboutLinks } from "../settings/AboutSettings";
import { useUi } from "../ui";
import { WordCountDialog } from "../workspace/WordCountDialog";
import { Button, Modal } from "./Dialog";
import { Heart } from "./icons";
import { NewProjectDialog } from "./NewProjectDialog";
import { SettingsDialog } from "./SettingsDialog";
import { SupportDialog } from "./SupportDialog";
import { Kbd } from "./ui/Kbd";

function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose} wide>
      {/* Focusable, so the arrow keys scroll it. */}
      <div tabIndex={0} role="region" aria-label="Shortcuts" className="max-h-[65vh] overflow-y-auto pr-2">
        {/* Columns in an element without a height limit: with one, they run off to the right. */}
        <div className="gap-8 sm:columns-2">
          {shortcutGroups().map(({ title, rows }) => (
            <section key={title} className="mb-5 break-inside-avoid-column">
              <h3 className="mb-1 text-[13px] font-semibold text-strong">{title}</h3>
              <dl className="text-[13px]">
                {rows.map((row) => (
                  <div key={`${row.keys} ${row.title}`} className="flex items-baseline justify-between gap-4 border-b border-border py-1 last:border-b-0">
                    <dt>{row.title}</dt>
                    <dd className="max-w-[55%] shrink-0 text-right">
                      <Kbd>{row.keys}</Kbd>
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </Modal>
  );
}

function AboutDialog({ onClose }: { onClose: () => void }) {
  const openDialog = useUi((s) => s.openDialog);
  return (
    <Modal title="About Texo" onClose={onClose}>
      <AboutFacts />
      <p className="mt-3 text-[13px] leading-[1.45] text-muted">
        A desktop LaTeX editor with a live PDF preview. Your projects stay plain folders on your disk.
      </p>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <AboutLinks />
        {/* Swaps this dialog for the support one, since only one global dialog shows at a time. */}
        <Button onClick={() => openDialog("support")}>
          <Heart size={14} /> Support Texo
        </Button>
        <Button variant="primary" onClick={onClose}>
          Close
        </Button>
      </div>
    </Modal>
  );
}

/** Dialogs any screen can open, plus their global shortcuts. */
export function GlobalDialogs() {
  const dialog = useUi((s) => s.dialog);
  const openDialog = useUi((s) => s.openDialog);
  const newTemplate = useUi((s) => s.newTemplate);
  const close = () => openDialog(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const asked = matchesKey(e, KEYS["app.shortcuts"]) ? "shortcuts" : matchesKey(e, KEYS["app.settings"]) ? "settings" : null;
      if (!asked) return;
      e.preventDefault();
      // Another part's dialog, such as a form being filled in, stays in front.
      if (!useUi.getState().dialog && document.querySelector('[aria-modal="true"]')) return;
      openDialog(asked);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openDialog]);

  if (dialog === "shortcuts") return <ShortcutsDialog onClose={close} />;
  if (dialog === "support") return <SupportDialog onClose={close} />;
  if (dialog === "about") return <AboutDialog onClose={close} />;
  if (dialog === "settings") return <SettingsDialog onClose={close} />;
  if (dialog === "wordCount") return <WordCountDialog onClose={close} />;
  if (dialog === "newProject") return <NewProjectDialog initial={newTemplate} onClose={close} />;
  return null;
}
