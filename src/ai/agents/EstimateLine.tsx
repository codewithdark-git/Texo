// What a task will roughly take, said before it starts. Texo never says a
// price: it doesn't know what the provider charges.
import { useEffect, useState } from "react";
import { agentsApi, type Estimate, type RunOptions } from "../../lib/agentsApi";

const compact = (n: number): string => {
  if (n < 1000) return String(Math.max(100, Math.round(n / 100) * 100));
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")} million`;
};

function range([a, b]: [number, number], show: (n: number) => string = String): string {
  const [x, y] = [show(a), show(b)];
  return x === y ? x : `${x} to ${y}`;
}

/** "About 10 to 30 requests to the model and 100k to 300k tokens, in 5 to 15 minutes." */
export function estimateText(e: Estimate): string {
  const requests = `${range(e.calls)} ${e.calls[1] === 1 ? "request" : "requests"} to the model`;
  const time = e.minutes ? `, in ${range(e.minutes)} ${e.minutes[1] === 1 ? "minute" : "minutes"}` : "";
  return `About ${requests} and ${range(e.tokens, compact)} tokens${time}.`;
}

/** What the numbers rest on. */
export function estimateBasis(e: Estimate): string {
  const paper = e.words ? `Your document has about ${e.words.toLocaleString("en-US")} words.` : "";
  const past = e.basedOn >= 2 ? `Based on ${e.basedOn} earlier tasks here.` : e.minutes ? "" : "Texo can tell the time after a first task here.";
  return [paper, past].filter(Boolean).join(" ");
}

/** The estimate for `kind` with these options; asked again when they change. */
export function useEstimate(project: string, kind: string, options: RunOptions): Estimate | null {
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const key = JSON.stringify(options);
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      agentsApi.estimate(project, kind, JSON.parse(key) as RunOptions).then(
        (e) => live && setEstimate(e),
        () => live && setEstimate(null),
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [project, kind, key]);
  return estimate;
}

export function EstimateLine({ estimate }: { estimate: Estimate | null }) {
  if (!estimate) return null;
  return (
    <p className="text-sm tabular-nums" aria-live="polite">
      {estimateText(estimate)} <span className="text-muted">{estimateBasis(estimate)}</span>
    </p>
  );
}
