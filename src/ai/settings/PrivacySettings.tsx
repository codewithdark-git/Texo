// Settings > Privacy: what leaves the computer and where it goes.
import { useEffect } from "react";
import { Button } from "../../components/Dialog";
import { Setting } from "../../settings/Setting";
import { useAiSettings } from "../aiPrefs";
import { updateAi } from "./useProviders";

const SENT: [string, string][] = [
  [
    "Explain and fix",
    "Sends your AI provider the error messages, a short part of the compile log, the lines around each error, the start of your main file, files the error names and the bibliography entries it mentions.",
  ],
  [
    "Chat and agents",
    "Send your AI provider your request, the files and pictures you attach, the project's notes, and the parts of project files (including text you haven't saved yet) the agent decides to read while it works. An agent can read any file in the project folder, but nothing outside it. Every step is listed in the run.",
  ],
  [
    "Paper and citation lookups",
    "Send only search words, titles, DOIs or arXiv ids to arXiv, Crossref, Semantic Scholar and doi.org (and OpenAlex when you add its key). Never your files.",
  ],
  [
    "Datasets and other open sources",
    "Search words go to the services turned on under Papers and web: Hugging Face, Zenodo, OpenML, DataCite, Figshare, Wikipedia, GitHub, Stack Exchange and Hacker News. Never your files.",
  ],
  [
    "Web search and web pages",
    "Search words go to the search service you set up under Papers and web (Tavily, Brave or your SearXNG server). Pages an agent opens are fetched from their own sites. Private and local network addresses are never fetched.",
  ],
];

export function PrivacySettings() {
  const accepted = useAiSettings((s) => s.settings.noticeAccepted.length);
  useEffect(() => void useAiSettings.getState().load(), []);
  return (
    <>
      <Setting id="privacy.sent">
        <dl className="space-y-2.5 leading-[1.45]">
          {SENT.map(([what, text]) => (
            <div key={what}>
              <dt className="text-strong">{what}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2.5 leading-[1.45]">
          Keys stay in your system's password store and are only sent to their own service. On a computer without one, Texo says so and keeps the key in
          a file only your user account can read. Changes from agents are kept in the project history and, unless you turned on “Apply changes
          automatically”, wait for your review. Each service handles what it receives under its own privacy terms.
        </p>
      </Setting>
      <Setting id="privacy.notice">
        {accepted > 0 ? (
          <Button onClick={() => void updateAi({ resetNotices: true })}>Show it again before the next request</Button>
        ) : (
          "It will be shown before the next request."
        )}
      </Setting>
    </>
  );
}
