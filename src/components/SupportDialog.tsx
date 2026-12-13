import { openUrl } from "@tauri-apps/plugin-opener";
import { ExternalLink, Heart, Star } from "./icons";
import { useUi } from "../ui";
import { Button, Modal } from "./Dialog";
import { Tooltip } from "./ui/Tooltip";

/** The contribution section of the studio's support page. */
export const SUPPORT_URL = "https://xcollab.pages.dev/support#contribute";
const REPO = "https://github.com/codewithdark-git/Texo";

const FUNDS: [string, string][] = [
  ["Maintenance", "Fixing bugs and keeping Texo working as systems change"],
  ["Infrastructure", "The services needed to build, test and publish"],
  ["Research", "Time to try an idea properly before it ships"],
  ["New features", "What comes next in Texo and the next product"],
];

/** The button at the foot of the start page's side bar. */
export function SupportButton() {
  const openDialog = useUi((s) => s.openDialog);
  return (
    <Button onClick={() => openDialog("support")} className="w-full justify-center">
      <Heart size={14} /> Support us
    </Button>
  );
}

/** The heart at the foot of the workspace's activity bar, which is always on screen. */
export function SupportActivityButton() {
  const openDialog = useUi((s) => s.openDialog);
  return (
    <Tooltip content="Support Texo" side="right">
      <button
        type="button"
        onClick={() => openDialog("support")}
        aria-label="Support Texo"
        className="group grid h-11 w-11 place-items-center rounded-lg text-top-dim hover:text-top-ink"
      >
        <Heart size={22} className="transition-transform duration-[var(--dur-3)] group-hover:scale-110" />
      </button>
    </Tooltip>
  );
}

export function SupportDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Support Texo" onClose={onClose}>
      <div className="space-y-3 text-sm leading-[1.45]">
        <p>
          Texo is free and has no ads. It keeps getting better because the people who use it choose to support the
          project with funds. Every contribution goes straight to development.
        </p>
        <div>
          <h3 className="mb-1 font-semibold text-strong">What supporters fund</h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            {FUNDS.map(([title, detail]) => (
              <div key={title} className="contents">
                <dt>{title}</dt>
                <dd className="text-muted">{detail}</dd>
              </div>
            ))}
          </dl>
        </div>
        <p className="text-muted">
          Pick any amount from $20, paid once. The support page takes you through payment, which Polar processes
          securely and sends you a receipt.
        </p>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => void openUrl(REPO)}
          className="inline-flex items-center gap-1.5 text-sm text-accent hover:underline"
          title="Starring the repository on GitHub helps too"
        >
          <Star size={14} /> Star on GitHub
        </button>
        <div className="flex gap-2">
          <Button onClick={onClose}>Not now</Button>
          <Button
            autoFocus
            variant="primary"
            onClick={() => {
              void openUrl(SUPPORT_URL);
              onClose();
            }}
          >
            <Heart size={14} /> Support Texo <ExternalLink size={14} />
          </Button>
        </div>
      </div>
    </Modal>
  );
}
