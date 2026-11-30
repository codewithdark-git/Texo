// Settings > About, and the facts it shares with the About dialog.
import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ExternalLink, Heart } from "../components/icons";
import { Button } from "../components/Dialog";
import { Logo } from "../components/Sidebar";
import { useApp } from "../store";
import { useUi } from "../ui";
import { Facts, Setting } from "./Setting";

export const REPO = "https://github.com/codewithdark-git/Texo";
const NOTICES = `${REPO}/blob/main/THIRD_PARTY_NOTICES.md`;

/** The logo, the version, the LaTeX engine in use and the licences. */
export function AboutFacts() {
  const [version, setVersion] = useState("");
  const engine = useApp((s) => s.engine);
  useEffect(() => {
    getVersion().then(setVersion, () => {});
  }, []);
  const engineName = !engine
    ? "…"
    : engine.bundled
      ? "Built-in engine (Tectonic)"
      : engine.compiler === "tectonic"
        ? "Tectonic"
        : (engine.distribution ?? "None found");
  return (
    <>
      <div className="mb-3 flex items-center gap-3">
        <Logo size={40} />
        <div>
          <div className="text-base font-semibold text-strong">Texo</div>
          <div className="text-[13px] text-muted">Version {version || "…"}</div>
        </div>
      </div>
      <div className="text-[13px]">
        <Facts
          rows={[
            ["LaTeX engine", engineName],
            ["Licence", "MIT"],
            [
              "Icons",
              <>
                Codicons by Microsoft, CC BY 4.0.{" "}
                <button type="button" className="text-link hover:underline" onClick={() => void openUrl(NOTICES)}>
                  Third-party notices
                </button>
              </>,
            ],
          ]}
        />
      </div>
    </>
  );
}

export function AboutLinks() {
  return (
    <>
      <Button onClick={() => void openUrl(`${REPO}/releases`)}>
        Releases <ExternalLink size={14} />
      </Button>
      <Button onClick={() => void openUrl(`${REPO}/issues`)}>
        Report a problem <ExternalLink size={14} />
      </Button>
    </>
  );
}

export function AboutSettings() {
  const openDialog = useUi((s) => s.openDialog);
  return (
    <>
      <Setting id="about.texo" title="About Texo" help="A desktop LaTeX editor with a live PDF preview. Your projects stay plain folders on your disk.">
        <AboutFacts />
        <div className="mt-3 flex flex-wrap gap-2">
          <AboutLinks />
        </div>
      </Setting>
      {/* Every release keeps a visible way to support Texo (see support.test.ts). */}
      <Setting id="about.support">
        <Button onClick={() => openDialog("support")}>
          <Heart size={14} /> Support Texo
        </Button>
      </Setting>
    </>
  );
}
