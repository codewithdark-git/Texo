/** THIRD_PARTY_NOTICES.md as plain reading text: no Markdown marks, and links as "name (address)". */
export function noticeText(md: string): string {
  return md
    .replace(/\r\n/g, "\n")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, name: string, to: string) => (/^https?:/.test(to) ? `${name} (${to})` : name))
    .replace(/^#{1,6} +/gm, "")
    .replace(/^> ?/gm, "")
    // One paragraph per line: the window wraps them.
    .replace(/([^\n])\n(?=[^\n])/g, "$1 ")
    .trim();
}
