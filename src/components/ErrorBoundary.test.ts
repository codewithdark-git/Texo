import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./Dialog", () => ({
  Modal: ({ title, children }: { title: string; children: unknown }) => createElement("div", { role: "dialog", title }, children as never),
  Button: ({ children, onClick }: { children: unknown; onClick: () => void }) => createElement("button", { onClick }, children as never),
}));

import { Crashed, ErrorBoundary } from "./ErrorBoundary";

const draw = (over = {}) => renderToStaticMarkup(createElement(Crashed, { part: "The editor", error: new Error("x is undefined"), onRetry: () => {}, ...over }));

describe("a part that crashed", () => {
  it("says so plainly and can be tried again, whatever its size", () => {
    for (const as of ["area", "bar", "dialog"] as const) {
      const html = draw({ as });
      expect(html, as).toContain("The editor stopped working");
      expect(html, as).toContain(">Try again</button>");
      expect(html, as).toContain("x is undefined");
      expect(html, as).toContain('role="alert"');
    }
  });

  it("can offer another way out, and copes with any thrown thing", () => {
    expect(draw({ other: { label: "Back to your projects", run: () => {} } })).toContain("Back to your projects");
    for (const error of [null, undefined, "text", { a: 1 }]) expect(draw({ error })).toContain("Try again");
  });

  it("takes the part's place until it is tried again", () => {
    const boundary = new ErrorBoundary({ part: "The chat", children: "fine" });
    expect(boundary.render()).toBe("fine");
    // A thrown null is a crash too.
    boundary.state = ErrorBoundary.getDerivedStateFromError(null);
    expect(renderToStaticMarkup(boundary.render() as never)).toContain("The chat stopped working");
    vi.spyOn(boundary, "setState").mockImplementation((s) => void (boundary.state = s as never));
    boundary.retry();
    expect(boundary.render()).toBe("fine");
  });
});
