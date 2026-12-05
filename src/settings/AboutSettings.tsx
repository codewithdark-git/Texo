// Settings > About, and the facts it shares with the About dialog.
import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ExternalLink, Heart } from "../components/icons";
import { Button } from "../components/Dialog";
import { Logo } from "../components/Sidebar";
import { useApp } from "../store";
import { useUi } from "../ui";
import { noticeText } from "./noticeText";
import { Facts, Setting } from "./Setting";

export const REPO = "https://github.com/codewithdark-git/Texo";

/** The notices that come with the app, as they are in THIRD_PARTY_NOTICES.md; read without a connection. */
function Notices() {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void import("../../THIRD_PARTY_NOTICES.md?raw").then(
      (m) => live && setText(noticeText(m.default)),
      () => live && setText("The notices couldn't be read. They are also in THIRD_PARTY_NOTICES.md, in Texo's program folder."),
    );
    return () => {
      live = false;
    };
  }, []);
  return (
    <div
      role="region"
      aria-label="Third-party notices"
      tabIndex={0}
      className="mt-3 max-h-64 overflow-auto rounded-sm border border-border-strong bg-bg px-3 py-2 text-xs leading-[1.5] whitespace-pre-wrap"
    >
      {text ?? "Loading…"}
    </div>
  );
}

/** The logo, the version, the LaTeX engine in use and the licences. */
export function AboutFacts() {
  const [version, setVersion] = useState("");
  const [notices, setNotices] = useState(false);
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
                <button type="button" aria-expanded={notices} className="text-link hover:underline" onClick={() => setNotices(!notices)}>
                  {notices ? "Hide third-party notices" : "Third-party notices"}
                </button>
              </>,
            ],
          ]}
        />
        {notices && <Notices />}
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
