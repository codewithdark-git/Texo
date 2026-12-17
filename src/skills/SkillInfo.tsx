// What there is to see about a skill before it is installed or allowed:
// what it can do, where it comes from, its licence, its files and their text.
import { useId, useState, type ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Glyph } from "../components/icons";
import { Facts } from "../settings/Setting";
import type { SkillSource, SkillText } from "../lib/skillsApi";
import { programsText, sourceText, sourceUrl, versionText, WHAT_IT_DOES } from "./skillsLogic";

export function SkillInfo({ text, source }: { text: SkillText; source: SkillSource }) {
  const programs = programsText(text.programs);
  const url = sourceUrl(source);
  const version = versionText(source);
  const rows: [string, ReactNode][] = [
    [
      "Comes from",
      url ? (
        <button type="button" onClick={() => void openUrl(url)} className="max-w-full truncate text-left text-accent hover:underline">
          {sourceText(source)}
        </button>
      ) : (
        <span className="break-words">{sourceText(source)}</span>
      ),
    ],
  ];
  if (version) rows.push(["Version", <span className="font-mono text-xs">{version}</span>]);
  rows.push(["Licence", text.license ?? "Not stated"]);
  if (text.author) rows.push(["Author", text.author]);
  if (text.compatibility) rows.push(["Made for", text.compatibility]);
  rows.push(["Files", <span className="break-words">{text.files.map((f) => f.path).join(", ")}</span>]);
  return (
    <>
      <p className="leading-[1.45]">{WHAT_IT_DOES}</p>
      {programs && (
        <p className="mt-2 flex gap-2 leading-[1.45]">
          <Glyph name="warning" className="mt-0.5 text-warning" />
          <span className="min-w-0 break-words">{programs}</span>
        </p>
      )}
      <div className="mt-3">
        <Facts rows={rows} />
      </div>
      <SkillFiles text={text} />
    </>
  );
}

/** The skill's files, with the text of the one picked. */
function SkillFiles({ text }: { text: SkillText }) {
  const id = useId();
  const [picked, setPicked] = useState(0);
  const file = text.files[picked] ?? text.files[0];
  return (
    <>
      <div className="mt-3 flex items-center gap-2">
        {text.files.length > 1 ? (
          <>
            <label htmlFor={id} className="shrink-0 font-semibold text-strong">
              Text of
            </label>
            <select
              id={id}
              value={text.files.indexOf(file)}
              onChange={(e) => setPicked(Number(e.target.value))}
              className="h-[30px] min-w-0 flex-1 rounded-sm border border-border-strong bg-input px-2 text-sm"
            >
              {text.files.map((f, i) => (
                <option key={f.path} value={i}>
                  {f.path}
                </option>
              ))}
            </select>
          </>
        ) : (
          <h3 className="font-semibold text-strong">SKILL.md</h3>
        )}
      </div>
      <pre
        tabIndex={0}
        aria-label={`Text of ${file.path}`}
        className="mt-1.5 rounded-sm border border-border bg-input px-3 py-2 font-mono text-xs leading-[1.5] break-words whitespace-pre-wrap select-text"
      >
        {file.text}
      </pre>
      {text.leftOut.length > 0 && <p className="mt-1.5 text-xs break-words text-muted">Left out, because Texo has no use for them: {text.leftOut.join(", ")}</p>}
    </>
  );
}
