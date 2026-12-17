// Which document a file is part of, for the parts of the workspace that look
// names up the way TeX would: from that document's folder. The compile store
// fills it in. It lives here so those parts don't need the compiler.
import type { FileEntry } from "../lib/api";
import { baseName, parentDir } from "./paths";
import { useWorkspace } from "./store";

/** The document of each file that has been in front. */
const known = new Map<string, string>();

export function noteDocument(file: string, document: string | null) {
  if (document) known.set(file, document);
  else known.delete(file);
}

export const forgetDocuments = () => known.clear();

/** A file shown inside the open one is part of the same document. */
const knownDocument = (file: string) => known.get(file) ?? known.get(useWorkspace.getState().active ?? "");

/** The document `file` is part of; the main document until Texo has worked it out. */
export const ownDocument = (file: string): string | null => knownDocument(file) ?? useWorkspace.getState().project?.mainDocument ?? null;

/** The folders to look in for what `file` names, best first. */
export function lookupFolders(file: string): string[] {
  const document = knownDocument(file);
  if (document) return [parentDir(document), parentDir(file)];
  // Not worked out yet: beside the file is never another document's figure.
  return [parentDir(file), parentDir(useWorkspace.getState().project?.mainDocument ?? "")];
}

/** A document's short name, with its folder when another file has the same one ("poster/main.tex"). */
export function documentName(path: string, files: FileEntry[] | undefined): string {
  const name = baseName(path);
  return files?.some((f) => !f.isDir && f.path !== path && baseName(f.path) === name) ? path : name;
}
