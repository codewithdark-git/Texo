// Installing a skill from a GitHub link or a folder: find it, read it, then
// install it. Closing the dialog before that leaves nothing behind.
import { useId, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { openSkillTab } from "../ai/tabs/aiTabsStore";
import { Button, Modal } from "../components/Dialog";
import { Glyph, Loader2 } from "../components/icons";
import { Choice } from "../components/settingsControls";
import { Input } from "../components/ui/Input";
import { errorText } from "../lib/api";
import { skillsApi, type FoundSkill, type FoundSkills, type SkillScope } from "../lib/skillsApi";
import { SkillInfo } from "./SkillInfo";
import { SCOPES } from "./skillsLogic";
import { useSkills } from "./skillsStore";

const nameOf = (s: FoundSkill) => s.text?.title ?? s.path.split("/").pop() ?? "SKILL.md";

/** The skill shown first: the first that can be installed. */
export const firstUsable = (found: FoundSkills) => Math.max(0, found.skills.findIndex((s) => s.text));

export function InstallDialog({ project }: { project: string }) {
  const id = useId();
  const [link, setLink] = useState("");
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<FoundSkills | null>(null);
  /** The newest look-up; an older answer is dropped. */
  const asked = useRef(0);
  const close = () => {
    asked.current++;
    useSkills.getState().setAdding(false);
  };

  const look = async (ask: () => Promise<FoundSkills>) => {
    const mine = ++asked.current;
    setLooking(true);
    setError(null);
    try {
      const got = await ask();
      if (mine === asked.current) setFound(got);
    } catch (err) {
      if (mine === asked.current) setError(errorText(err));
    } finally {
      if (mine === asked.current) setLooking(false);
    }
  };
  const chooseFolder = async () => {
    const dir = await openDialog({ directory: true, multiple: false, title: "Choose a folder with a skill" });
    if (typeof dir === "string") void look(() => skillsApi.fromFolder(dir));
  };

  if (found) return <FoundDialog project={project} found={found} onBack={() => setFound(null)} onClose={close} />;
  return (
    <Modal title="Install a skill" onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (link.trim() && !looking) void look(() => skillsApi.fromGithub(link.trim()));
        }}
      >
        <p className="mb-3 text-sm leading-[1.45] text-muted">A skill is a folder with a SKILL.md file: written instructions for one kind of job. You read it before anything is installed.</p>
        <label htmlFor={id} className="mb-1 block text-sm">
          Link to a repository, a folder or a SKILL.md file on GitHub
        </label>
        <Input
          id={id}
          autoFocus
          value={link}
          placeholder="https://github.com/…"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          onChange={(e) => {
            setLink(e.target.value);
            setError(null);
          }}
        />
        {error && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {error}
          </p>
        )}
        <div className="mt-4 flex items-center gap-2">
          <Button disabled={looking} onClick={() => void chooseFolder()}>
            <Glyph name="folder-opened" /> Choose a folder…
          </Button>
          <span className="flex-1" />
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!link.trim() || looking}>
            {looking && <Loader2 size={14} className="animate-spin" />} Look it up
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** What was found, one to read and install at a time. */
export function FoundDialog({ project, found, onBack, onClose }: { project: string; found: FoundSkills; onBack: () => void; onClose: () => void }) {
  const id = useId();
  const [picked, setPicked] = useState(() => firstUsable(found));
  const [scope, setScope] = useState<SkillScope>("project");
  const [done, setDone] = useState<number[]>([]);
  const busy = useSkills((s) => s.busy);
  const skill = found.skills[picked];
  const several = found.skills.length > 1;

  const install = async () => {
    const text = skill.text;
    if (!text) return;
    const ok = await useSkills.getState().install(project, scope, { kind: "found", token: found.token, index: picked }, text.title);
    if (!ok) return;
    if (several) setDone((d) => [...d, picked]);
    else {
      onClose();
      openSkillTab(text.name);
    }
  };

  return (
    <Modal title={several ? "Choose a skill to install" : `Install the skill ${nameOf(skill)}?`} onClose={onClose} wide>
      {/* Only the text scrolls, so the buttons always show. */}
      <div className="flex max-h-[calc(100vh-7rem)] flex-col text-sm">
        {several && (
          <div className="mb-3 flex shrink-0 items-center gap-2">
            <label htmlFor={id} className="shrink-0 font-semibold text-strong">
              Skill
            </label>
            <select
              id={id}
              autoFocus
              value={picked}
              onChange={(e) => setPicked(Number(e.target.value))}
              className="h-[30px] min-w-0 flex-1 rounded-sm border border-border-strong bg-input px-2 text-sm"
            >
              {found.skills.map((s, i) => (
                <option key={s.path} value={i}>
                  {nameOf(s)}
                  {done.includes(i) ? " (installed)" : s.problem ? " (can't be installed)" : ""}
                </option>
              ))}
            </select>
            <span className="shrink-0 text-muted tabular-nums">{found.skills.length} found</span>
          </div>
        )}
        {skill.text ? (
          <div key={picked} className="min-h-0 overflow-y-auto pr-2">
            <p className="mb-3 leading-[1.45] text-strong">{skill.text.description}</p>
            <SkillInfo text={skill.text} source={skill.source} />
          </div>
        ) : (
          <p role="alert" className="text-danger">
            This skill can't be installed. {skill.problem}
          </p>
        )}
        <div className="mt-4 flex shrink-0 flex-wrap items-center gap-2">
          <Choice<SkillScope> label="Install for" value={scope} options={SCOPES} onChange={setScope} />
          <span className="flex-1" />
          {done.length > 0 ? <Button onClick={onClose}>Done</Button> : <Button onClick={onBack}>Back</Button>}
          <Button variant="primary" disabled={!skill.text || busy || done.includes(picked)} onClick={() => void install()}>
            {done.includes(picked) ? "Installed" : "Install"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
