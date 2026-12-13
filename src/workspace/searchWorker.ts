// Runs a search with a regular expression away from the window: some patterns
// take forever on some lines, and a worker can be stopped (searchRunner.ts).
import { compileQuery, searchFiles, type SearchOptions } from "./searchCore";

export interface SearchJob {
  files: { path: string; text: string }[];
  query: string;
  options: SearchOptions;
  limit: number;
}

self.onmessage = ({ data }: MessageEvent<SearchJob>) => {
  const re = compileQuery(data.query, data.options);
  self.postMessage(re instanceof RegExp ? searchFiles(data.files, re, data.limit) : { files: [], total: 0, capped: false });
};
