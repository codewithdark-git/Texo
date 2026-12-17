// A line to the agent while it works: it reads it before its next step.
import { useState, type FormEvent } from "react";
import { agentsApi, type RunSummary } from "../../lib/agentsApi";
import { Button } from "../../components/Dialog";
import { Input } from "../../components/ui/Input";
import { errorText } from "./actions";

export function SayBox({ run }: { run: RunSummary }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      await agentsApi.say(run.id, text.trim());
      setText("");
      setNote({ text: "Sent. The agent reads it before its next step." });
    } catch (err) {
      setNote({ text: errorText(err), bad: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void send(e)} className="max-w-[640px]">
      <div className="flex gap-2">
        <Input
          aria-label="Tell the agent something"
          placeholder="Tell the agent something, such as “leave the abstract alone”"
          value={text}
          maxLength={8000}
          onChange={(e) => {
            setText(e.target.value);
            setNote(null);
          }}
        />
        <Button type="submit" disabled={busy || !text.trim()}>
          Send
        </Button>
      </div>
      <p role="status" className={`mt-1 text-xs empty:hidden ${note?.bad ? "text-danger" : "text-muted"}`}>
        {note?.text}
      </p>
    </form>
  );
}
