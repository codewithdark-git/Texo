// The chat beside the editor, for those who move it there from its tab, with
// the box you write in at its bottom. While the Chat tab is in front this shows a line instead, so there
// is only ever one box on screen.
import { closeAiTab } from "../../ai/tabs/AiTabView";
import { openChatTab, useAiTabs } from "../../ai/tabs/aiTabsStore";
import { ChatBody } from "../../ai/chat/ChatTab";
import { ChatHistory } from "../../ai/chat/ChatHistory";
import { useChat } from "../../ai/chat/chatStore";
import { focusComposer } from "../../ai/composer/composerFocus";
import { IconButton, noteClass, ViewHeader } from "./ViewHeader";

function showHere() {
  closeAiTab("chat");
  focusComposer();
}

export function ChatSideBar({ project }: { project: string }) {
  const inTab = useAiTabs((s) => s.active === "chat");
  const title = useChat((s) => s.current?.title);
  if (inTab) {
    return (
      <section aria-label="Chat" className="flex h-full min-h-0 flex-col">
        <ViewHeader title="Chat" />
        <p className={noteClass}>
          The chat is open in an editor tab.{" "}
          <button type="button" onClick={showHere} className="text-link hover:underline">
            Show it here
          </button>
        </p>
      </section>
    );
  }
  return (
    <section aria-label="Chat" className="flex h-full min-h-0 flex-col">
      <ChatHistory className="shrink-0">
        {({ open, toggle }) => (
          <ViewHeader
            title={title ? `Chat: ${title}` : "Chat"}
            actions={
              <>
                <IconButton
                  label="New chat"
                  icon="add"
                  onClick={() => {
                    useChat.getState().startNew();
                    focusComposer();
                  }}
                />
                <IconButton label="Your chats in this project" icon="history" aria-haspopup="listbox" aria-expanded={open} onClick={toggle} />
                <IconButton label="Open as a tab" icon="go-to-file" onClick={openChatTab} />
              </>
            }
          />
        )}
      </ChatHistory>
      <ChatBody project={project} />
    </section>
  );
}
