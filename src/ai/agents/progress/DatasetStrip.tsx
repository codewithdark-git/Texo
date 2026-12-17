// The datasets an agent step found (`step.data.datasets`): title, source,
// licence and a link to the dataset's page. Laid out like the papers a step
// found. Every field is text from outside, so it is only ever shown as text.
import { openUrl } from "@tauri-apps/plugin-opener";
import { useState } from "react";
import { ChevronDown, ExternalLink, Table } from "../../../components/icons";
import { toast } from "../../../ui";
import { stepDatasets, type FoundDataset } from "./progressModel";

/** Datasets shown before "Show n more". */
const SHOWN = 3;

/** "Zenodo, licence cc-by-4.0, 2021, 12.0 MB" */
export function datasetFacts(d: FoundDataset): string {
  return [d.sourceLabel, d.licence ? `licence ${d.licence}` : "licence not stated", d.year ? String(d.year) : null, d.size].filter(Boolean).join(", ");
}

export function DatasetStrip({ datasets }: { datasets: unknown[] }) {
  const [all, setAll] = useState(false);
  const items = stepDatasets({ data: { datasets } });
  if (items.length === 0) return null;
  const shown = all ? items : items.slice(0, SHOWN);
  const more = items.length - shown.length;
  return (
    <div className="mt-1.5">
      <ul aria-label="Datasets found" className="flex flex-col">
        {shown.map((d) => (
          <li key={`${d.source} ${d.id}`}>
            <button
              type="button"
              onClick={() => void openUrl(d.url).catch(() => toast("Texo couldn't open that link.", "error"))}
              title={`Open ${d.url}`}
              className="flex w-full items-start gap-2 rounded-sm px-1 py-0.5 text-left hover:bg-surface-2"
            >
              <Table size={13} className="mt-0.5 shrink-0 text-muted" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{d.title}</span>
                <span className="block truncate text-xs text-muted">{datasetFacts(d)}</span>
              </span>
              <ExternalLink size={12} className="mt-0.5 shrink-0 text-muted" />
            </button>
          </li>
        ))}
      </ul>
      {more > 0 && (
        <button type="button" onClick={() => setAll(true)} className="mt-1 inline-flex items-center gap-1 rounded px-1 text-xs text-muted hover:text-text">
          <ChevronDown size={12} /> Show {more} more
        </button>
      )}
    </div>
  );
}
