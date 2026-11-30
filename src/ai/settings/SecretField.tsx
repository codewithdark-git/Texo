// A field for an API key. It saves, replaces or removes a key and only ever
// learns whether one is saved: a key goes straight to the backend, and what
// was typed is dropped from the page as soon as it has been sent.
import { useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { CheckCircle2, ExternalLink, ShieldAlert } from "../../components/icons";
import { Button } from "../../components/Dialog";
import { fieldClass } from "../../settings/Setting";

interface SecretFieldProps {
  /** What the key is for, such as "Tavily key". */
  label: string;
  placeholder?: string;
  hasKey: boolean;
  /** Where it is kept; "file" is the less secure fallback. */
  storage: "keychain" | "file" | null;
  warning: string | null;
  /** Both say whether it worked, and show their own errors. */
  onSave: (key: string) => Promise<boolean>;
  onRemove: () => Promise<boolean>;
}

export function SecretField({ label, placeholder = "Paste your key here", hasKey, storage, warning, onSave, onRemove }: SecretFieldProps) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const save = async () => {
    const key = value.trim();
    if (!key || busy) return;
    setBusy(true);
    const saved = await onSave(key);
    // Drop the key from the page either way.
    setValue("");
    setBusy(false);
    if (saved) setReplacing(false);
  };

  const remove = async () => {
    setBusy(true);
    const removed = await onRemove();
    setBusy(false);
    if (removed) setConfirmRemove(false);
  };

  return (
    <>
      {hasKey && !replacing ? (
        <div className="flex min-h-[26px] flex-wrap items-center gap-2">
          {confirmRemove ? (
            <>
              <span className="mr-1">Remove the saved key?</span>
              <Button autoFocus onClick={() => setConfirmRemove(false)}>
                Cancel
              </Button>
              <Button variant="danger" disabled={busy} onClick={() => void remove()}>
                Remove
              </Button>
            </>
          ) : (
            <>
              <span className="mr-1 flex items-center gap-1.5">
                <CheckCircle2 size={16} className="text-success" /> A key is saved.
              </span>
              <Button onClick={() => setReplacing(true)}>Replace…</Button>
              <Button onClick={() => setConfirmRemove(true)}>Remove…</Button>
            </>
          )}
        </div>
      ) : (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <input
            type="password"
            aria-label={label}
            placeholder={placeholder}
            autoComplete="off"
            spellCheck={false}
            autoFocus={replacing}
            className={fieldClass}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <Button type="submit" variant="primary" disabled={busy || !value.trim()}>
            Save
          </Button>
          {replacing && (
            <Button
              onClick={() => {
                setReplacing(false);
                setValue("");
              }}
            >
              Cancel
            </Button>
          )}
        </form>
      )}
      {hasKey && storage === "file" && (
        <p className="mt-2 flex items-start gap-1.5 text-warning">
          <ShieldAlert size={16} className="mt-px shrink-0" />
          {warning ?? "This computer has no password store Texo can use, so the key is saved in a file only your user account can read. That is less secure."}
        </p>
      )}
    </>
  );
}

/** Opens the page where a service gives out its keys. */
export function KeyLink({ name, url }: { name: string; url: string }) {
  return (
    <button type="button" className="mt-2 inline-flex items-center gap-1 text-link hover:underline" onClick={() => void openUrl(url)}>
      Get your {name} key <ExternalLink size={14} />
    </button>
  );
}
