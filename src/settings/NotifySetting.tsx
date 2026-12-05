// Settings > Chat and agents: notifications about background tasks.
import { useState } from "react";
import { AgentsSettings } from "../ai/settings/AgentsSettings";
import { getTaskNotify, setTaskNotify } from "../lib/taskNotify";
import { ToggleSetting } from "./Setting";

export function NotifySetting() {
  const [on, setOn] = useState(getTaskNotify);
  return (
    <ToggleSetting
      id="agents.notify"
      checked={on}
      onChange={(next) => {
        setTaskNotify(next);
        setOn(next);
      }}
    />
  );
}

export function ChatAndAgents() {
  return (
    <>
      <AgentsSettings />
      <NotifySetting />
    </>
  );
}
