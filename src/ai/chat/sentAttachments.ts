// The files that went with a chat message, for a task started from its answer.
import type { ChatMessage } from "../../lib/chatApi";
import type { Attachment } from "../../lib/agentsApi";
import { base64Of, MAX_RUN_ATTACHMENTS } from "../agents/runAttachments";

const unescape = (s: string) => s.replace(/&lt;/g, "<").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

/** The text of each attached file, as it was saved with the message. */
function savedTexts(contextText: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of contextText.matchAll(/<attachment name="([^"]*)">\n([\s\S]*?)\n<\/attachment>/g)) out.set(unescape(m[1]), m[2]);
  return out;
}

export function sentAttachments(asked: ChatMessage): Attachment[] {
  if (asked.role !== "user") return [];
  const texts = savedTexts(asked.contextText ?? "");
  const out: Attachment[] = [];
  for (const a of asked.attachments ?? []) {
    const text = texts.get(a.name);
    if (a.kind === "image" && a.dataUrl) out.push({ name: a.name, mime: a.mime, dataBase64: base64Of(a.dataUrl) });
    else if (text !== undefined) out.push({ name: a.name, mime: a.mime, text });
  }
  return out.slice(0, MAX_RUN_ATTACHMENTS);
}
