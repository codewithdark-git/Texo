// One skill in an editor tab: what it is, its full text, and the buttons to
// install it, allow it, switch it on and off, update it or remove it.
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "../components/Dialog";
import { Glyph, Loader2 } from "../components/icons";
import { Choice, Toggle } from "../components/settingsControls";
import { errorText } from "../lib/api";
import { skillsApi, type InstalledSkill, type SkillDetail, type SkillScope, type SkillText, type SkillUpdate } from "../lib/skillsApi";
import { toast } from "../ui";
import { SkillInfo } from "./SkillInfo";
import { canUpdate, needsLook, SCOPE_LABELS, SCOPES, stateText, titleFromName } from "./skillsLogic";
import { useSkills } from "./skillsStore";
import { UpdateDialog } from "./UpdateDialog";

export function SkillPage({ project, name }: { project: string; name: string }) {
  const list = useSkills((s) => (s.project === project ? s.list : null));
  const listError = useSkills((s) => s.error);
  const [wanted, setWanted] = useState<SkillScope>("project");
  useEffect(() => {
    void useSkills.getState().load(project);
  }, [project]);

  const copies = list?.installed.filter((s) => s.name === name) ?? [];
  const installed = copies.find((s) => s.scope === wanted) ?? copies[0];
  const offered = !!list?.available.some((s) => s.name === name);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-5 pt-4 pb-8 text-sm">
        {!list ? (
          <p className={listError ? "text-danger" : "text-muted"}>{listError ?? "Loading the skill…"}</p>
        ) : installed ? (
          <>
            {copies.length > 1 && (
              <div className="mb-3">
                <Choice<SkillScope> label="Copy" value={installed.scope} options={SCOPES} onChange={setWanted} />
              </div>
            )}
            <Installed key={installed.scope} project={project} skill={installed} />
          </>
        ) : offered ? (
          <Available project={project} name={name} />
        ) : (
          <p>The skill {titleFromName(name)} isn't installed in this project.</p>
        )}
      </div>
    </div>
  );
}

function Title({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <header className="mb-4 border-b border-border pb-4">
      <h2 className="text-base font-semibold text-strong">{title}</h2>
      {description && <p className="mt-1 leading-[1.45]">{description}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">{children}</div>
    </header>
  );
}

function Available({ project, name }: { project: string; name: string }) {
  const [text, setText] = useState<SkillText | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scope, setScope] = useState<SkillScope>("all");
  const busy = useSkills((s) => s.busy);
  useEffect(() => {
    let live = true;
    skillsApi.getAvailable(name).then(
      (t) => live && setText(t),
      (err) => live && setError(errorText(err)),
    );
    return () => {
      live = false;
    };
  }, [name]);
  if (!text) return <p className={error ? "text-danger" : "text-muted"}>{error ?? "Loading the skill…"}</p>;
  return (
    <>
      <Title title={text.title} description={text.description}>
        <Choice<SkillScope> label="Install for" value={scope} options={SCOPES} onChange={setScope} />
        <Button variant="primary" disabled={busy} onClick={() => void useSkills.getState().install(project, scope, { kind: "bundled", name }, text.title)}>
          Install
        </Button>
      </Title>
      <SkillInfo text={text} source={{ kind: "texo" }} />
    </>
  );
}

function Installed({ project, skill }: { project: string; skill: InstalledSkill }) {
  const [detail, setDetail] = useState<SkillDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [update, setUpdate] = useState<SkillUpdate | null>(null);
  const [checking, setChecking] = useState(false);
  const busy = useSkills((s) => s.busy);
  const version = useSkills((s) => s.version);
  useEffect(() => {
    let live = true;
    skillsApi.get(project, skill.name, skill.scope).then(
      (d) => {
        if (!live) return;
        setDetail(d);
        setError(null);
      },
      (err) => live && setError(errorText(err)),
    );
    return () => {
      live = false;
    };
    // `state`: the files may have changed on disk since the last look.
  }, [project, skill.name, skill.scope, skill.state, version]);

  const store = useSkills.getState;
  const text = detail?.text ?? null;
  // What is said and what can be pressed belong to the text on the page.
  const now = detail?.installed ?? skill;
  const note = stateText(now);
  const check = async () => {
    setChecking(true);
    try {
      const found = await skillsApi.checkUpdate(project, skill.name, skill.scope);
      if (found) setUpdate(found);
      else toast(`${skill.title} is up to date`, "info");
    } catch (err) {
      toast(errorText(err), "error");
    } finally {
      setChecking(false);
    }
  };

  return (
    <>
      <Title title={now.title} description={now.description}>
        {(now.state === "on" || now.state === "off") && (
          <label className="mr-2 flex items-center gap-2">
            <Toggle label={`Use the skill ${now.title}`} checked={now.state === "on"} onChange={(on) => void store().setEnabled(project, now, on)} />
            The chat and agents may use it
          </label>
        )}
        {needsLook(now) && (
          <Button variant="primary" disabled={busy || !text} onClick={() => text && void store().allow(project, now, text.hash)}>
            Allow this skill
          </Button>
        )}
        {canUpdate(now) && now.state !== "blocked" && now.state !== "broken" && (
          <Button disabled={busy || checking} onClick={() => void check()}>
            {checking && <Loader2 size={14} className="animate-spin" />}
            {now.newer ? "See the update" : "Check for updates"}
          </Button>
        )}
        <Button disabled={busy} onClick={() => void store().remove(project, now)}>
          Remove
        </Button>
        <span className="text-muted">{SCOPE_LABELS[now.scope]}</span>
      </Title>
      {note && (
        <p role="status" className="mb-3 flex gap-2 leading-[1.45]">
          <Glyph name="warning" className="mt-0.5 text-warning" />
          <span>{note}</span>
        </p>
      )}
      {error ? <p className="text-danger">{error}</p> : text ? <SkillInfo key={text.hash} text={text} source={now.source} /> : !detail && <p className="text-muted">Loading the skill…</p>}
      {update && <UpdateDialog project={project} skill={now} update={update} onClose={() => setUpdate(null)} />}
    </>
  );
}
