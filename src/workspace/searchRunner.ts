// Runs a project search over the files' texts. Plain text is looked for right
// here; a regular expression runs in a worker, which is stopped when it takes
// too long, so a bad pattern never freezes the window. Replace uses the same
// finder, so it changes exactly what the search shows.
import { compileQuery, MAX_HITS, searchFiles, type SearchOptions, type SearchResult } from "./searchCore";
import type { SearchJob } from "./searchWorker";

/** How long one batch of files may take. */
export const PATIENCE_MS = 3000;
/** Files read at a time. */
const BATCH = 16;

export const SLOW_PATTERN = "This pattern takes too long on this project. Try a simpler one.";

type SearchFile = SearchJob["files"][number];

/** The part of a Worker used here. */
export interface WorkerLike {
  postMessage(job: SearchJob): void;
  terminate(): void;
  onmessage: ((e: MessageEvent<SearchResult>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
}

export interface Finder {
  /** Rejects with plain words when the pattern takes too long. */
  find: (files: SearchFile[], limit: number) => Promise<SearchResult>;
  /** Stops the search, also one at work. */
  stop: () => void;
}

const startWorker = (): WorkerLike => new Worker(new URL("./searchWorker.ts", import.meta.url), { type: "module" }) as WorkerLike;

export function createFinder(query: string, options: SearchOptions, start = startWorker, patience = PATIENCE_MS): Finder {
  if (!options.regex) {
    const re = compileQuery(query, options);
    return { find: async (files, limit) => (re instanceof RegExp ? searchFiles(files, re, limit) : { files: [], total: 0, capped: false }), stop: () => {} };
  }
  let worker: WorkerLike | null = null;
  let giveUp: ((why: Error) => void) | null = null;
  const stop = (why = "Stopped.") => {
    worker?.terminate();
    worker = null;
    giveUp?.(new Error(why));
    giveUp = null;
  };
  return {
    stop,
    find: (files, limit) =>
      new Promise<SearchResult>((resolve, reject) => {
        const at = (worker ??= start());
        const timer = setTimeout(() => stop(SLOW_PATTERN), patience);
        giveUp = (why) => {
          clearTimeout(timer);
          reject(why);
        };
        at.onmessage = (e) => {
          clearTimeout(timer);
          giveUp = null;
          resolve(e.data);
        };
        at.onerror = () => stop("The search couldn't run. Try again.");
        at.postMessage({ files, query, options, limit });
      }),
  };
}

/** What a search found, with the text of each file it found something in. */
export interface Found extends SearchResult {
  texts: Map<string, string>;
}

/** Searches the files in order, up to `limit` matches. Null when `live` turned false on the way. */
export async function searchProject(
  paths: string[],
  read: (path: string) => Promise<string | null>,
  finder: Finder,
  live: () => boolean,
  limit = MAX_HITS,
): Promise<Found | null> {
  const out: Found = { files: [], total: 0, capped: false, texts: new Map() };
  for (let i = 0; i < paths.length && !out.capped; i += BATCH) {
    const texts = await Promise.all(paths.slice(i, i + BATCH).map(read));
    if (!live()) return null;
    const files = texts.flatMap((text, j) => (text === null ? [] : [{ path: paths[i + j], text }]));
    const found = await finder.find(files, limit - out.total);
    if (!live()) return null;
    for (const f of found.files) {
      out.files.push(f);
      out.texts.set(f.path, files.find((x) => x.path === f.path)!.text);
    }
    out.total += found.total;
    out.capped = found.capped || out.total >= limit;
  }
  return out;
}
