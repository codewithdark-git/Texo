// Keeps a crash in one part of the window to that part: the rest goes on, and
// "Try again" draws the part anew. What was typed lives outside the parts (the
// editor's models, the chat's drafts), so it is still there.
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button, Modal } from "./Dialog";
import { PlainWindowBar } from "./WindowBar";

interface Props {
  /** The part, as a sentence starts with it: "The editor". */
  part: string;
  children: ReactNode;
  /** "bar" is one line; "dialog" is for what opens over the window; "window" is all of it. */
  as?: "area" | "bar" | "dialog" | "window";
  /** Another way out, such as closing the dialog that crashed. */
  other?: { label: string; run: () => void };
}

interface State {
  error: unknown;
  failed: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, failed: false };

  static getDerivedStateFromError(error: unknown): State {
    return { error, failed: true };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(`${this.props.part} crashed`, error, info.componentStack);
  }

  retry = () => this.setState({ error: null, failed: false });

  render() {
    return this.state.failed ? <Crashed {...this.props} error={this.state.error} onRetry={this.retry} /> : this.props.children;
  }
}

export function Crashed({ part, as = "area", other, error, onRetry }: Omit<Props, "children"> & { error: unknown; onRetry: () => void }) {
  const said = error instanceof Error ? error.message : String(error ?? "");
  const leave = other && (
    <Button
      onClick={() => {
        other.run();
        onRetry();
      }}
    >
      {other.label}
    </Button>
  );
  if (as === "bar") {
    return (
      <div role="alert" title={said} className="flex h-10 shrink-0 items-center gap-2 border-y border-border bg-surface px-3 text-sm">
        {part} stopped working.
        <button type="button" onClick={onRetry} className="text-link hover:underline">
          Try again
        </button>
      </div>
    );
  }
  const body = (
    <>
      <p>What you typed is kept.</p>
      {said && <p className="mt-1 line-clamp-3 font-mono text-xs break-words text-muted">{said}</p>}
    </>
  );
  if (as === "dialog") {
    return (
      <Modal title={`${part} stopped working`} onClose={other ? () => (other.run(), onRetry()) : onRetry}>
        <div role="alert" className="text-sm leading-[1.45]">
          {body}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          {leave}
          <Button variant="primary" onClick={onRetry}>
            Try again
          </Button>
        </div>
      </Modal>
    );
  }
  const area = (
    <div role="alert" className="h-full min-h-0 w-full flex-1 overflow-auto p-5 text-sm leading-[1.45]">
      <p className="font-semibold text-strong">{part} stopped working.</p>
      {body}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button onClick={onRetry}>Try again</Button>
        {leave}
      </div>
    </div>
  );
  if (as !== "window") return area;
  return (
    <div className="flex h-full flex-col">
      <PlainWindowBar />
      {area}
    </div>
  );
}
