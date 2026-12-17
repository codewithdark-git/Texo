// The templates behind "New project…" (Start on the first page, Ctrl+N
// there, and the app menu): a list by kind, with the chosen one beside it.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { AlertCircle } from "./icons";
import type { Template } from "../lib/api";
import { uniqueName } from "../lib/projects";
import { CATEGORIES, TEMPLATES, TemplateThumb, lastTemplate, rememberTemplate, templateInfo } from "../lib/templates";
import { useApp } from "../store";
import { paperPageWanted, wantPaperPage } from "../ai/paper/openPaper";
import { Button, Modal } from "./Dialog";
import { Input } from "./ui/Input";

/** The templates in the order the list shows them. */
const ORDER = CATEGORIES.flatMap((c) => TEMPLATES.filter((t) => t.category === c));

export function NewProjectDialog({ initial, onClose }: { initial?: Template; onClose: () => void }) {
  const app = useApp();
  const taken = app.projects.map((p) => p.name);
  const suggest = (t: Template) => uniqueName(templateInfo(t).name, taken);
  const [template, setTemplate] = useState<Template>(() => initial ?? lastTemplate());
  const [name, setName] = useState(() => suggest(template));
  // Picking another template updates the name until the user types their own.
  const [edited, setEdited] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    input.current?.select();
    list.current?.querySelector('[aria-checked="true"]')?.scrollIntoView({ block: "nearest" });
  }, []);

  const pick = (t: Template) => {
    setTemplate(t);
    if (!edited) setName(suggest(t));
  };

  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const create = async (t: Template = template) => {
    // A double-clicked row wins over a name suggested for another template.
    const finalName = (edited ? name : suggest(t)).trim();
    if (!finalName || busy) return;
    setBusy(true);
    setFailure(null);
    const ok = await app.createProject(finalName, t);
    setBusy(false);
    if (ok) {
      rememberTemplate(t);
      onClose();
    } else {
      // Stay open with the name kept, so the user can fix it and try again.
      setFailure(useApp.getState().error ?? "The project could not be created.");
      useApp.getState().dismissError();
    }
  };

  // Arrow keys move between rows (and select, like a radio group); Enter creates.
  const onRowKey = (e: KeyboardEvent<HTMLButtonElement>, t: Template) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void create(t);
      return;
    }
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const home = e.key === "Home" ? 0 : e.key === "End" ? ORDER.length - 1 : null;
    if (step === undefined && home === null) return;
    e.preventDefault();
    const index = ORDER.findIndex((x) => x.id === t);
    const next = ORDER[home ?? (index + step! + ORDER.length) % ORDER.length];
    pick(next.id);
    list.current?.querySelector<HTMLButtonElement>(`[data-template="${next.id}"]`)?.focus();
  };

  const info = templateInfo(template);
  const cancel = () => {
    wantPaperPage(false);
    onClose();
  };

  return (
    <Modal title={paperPageWanted() ? "Write a paper: pick its template" : "New project"} onClose={cancel} wide>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <div className="flex gap-4">
          <div
            ref={list}
            role="radiogroup"
            aria-label="Templates"
            className="max-h-[calc(100vh-15rem)] w-48 shrink-0 overflow-y-auto rounded-sm border border-border-strong bg-bg py-1"
          >
            {CATEGORIES.map((c) => (
              <div key={c} role="group" aria-label={c}>
                <div aria-hidden="true" className="flex h-7 items-center px-2 text-xs text-muted">
                  {c}
                </div>
                {ORDER.filter((t) => t.category === c).map((t) => {
                  const selected = t.id === template;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={`${t.title}: ${t.description}`}
                      data-template={t.id}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => pick(t.id)}
                      onDoubleClick={() => void create(t.id)}
                      onKeyDown={(e) => onRowKey(e, t.id)}
                      className={`flex h-7 w-full items-center pr-2 pl-4 text-left text-sm ${
                        selected ? "bg-selected text-selected-ink" : "hover:bg-surface-2"
                      }`}
                    >
                      {t.title}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="flex min-w-0 flex-1 flex-col text-sm">
            <div className="flex gap-4" aria-live="polite">
              <div className="min-w-0 flex-1">
                <h3 className="font-semibold text-strong">{info.title}</h3>
                <p className="mt-0.5 leading-[1.45] text-muted">{info.description}</p>
                <div className="mt-2.5">What you get</div>
                <ul className="mt-0.5 list-disc space-y-0.5 pl-4 text-muted">
                  {info.features.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              </div>
              <TemplateThumb template={template} className="h-36 w-32 shrink-0" />
            </div>

            <div className="mt-auto pt-4">
              <label htmlFor="new-project-name" className="mb-1 block">
                Project name
              </label>
              <Input
                id="new-project-name"
                ref={input}
                autoFocus
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setEdited(true);
                }}
              />
              <p className="mt-1 truncate text-xs text-muted" title={app.settings?.projectsRoot}>
                Saved in {app.settings?.projectsRoot}
              </p>
              {failure && (
                <p role="alert" className="mt-2 flex items-start gap-1.5">
                  <AlertCircle size={14} className="mt-0.5 text-danger" /> {failure}
                </p>
              )}
            </div>
          </div>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={cancel}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!name.trim() || busy}>
            {busy ? "Creating…" : "Create"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
