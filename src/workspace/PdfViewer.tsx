import { useEffect, useRef, useState } from "react";
import * as pdfjs from "pdfjs-dist";
import { EventBus, PDFFindController, PDFLinkService, PDFViewer } from "pdfjs-dist/web/pdf_viewer.mjs";
import "pdfjs-dist/web/pdf_viewer.css";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { invoke } from "@tauri-apps/api/core";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { Glyph, Loader2 } from "../components/icons";
import { Menu, type MenuItem } from "../components/Menu";
import { inputClass } from "../components/ui/Input";
import { api, errorText } from "../lib/api";
import { shownDocument, useCompile } from "./compileStore";
import { revealSource } from "./EditorPane";
import { baseName } from "./paths";
import { useWorkspace } from "./store";
import { toast } from "../ui";
import { IconButton } from "./views/ViewHeader";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const PREFS_KEY = "texo.pdf";
const ZOOMS: [string, string][] = [
  ["page-width", "Fit width"],
  ["page-fit", "Fit page"],
  ["0.5", "50%"],
  ["0.75", "75%"],
  ["1", "100%"],
  ["1.25", "125%"],
  ["1.5", "150%"],
  ["2", "200%"],
  ["3", "300%"],
];
const THUMB_WIDTH = 240;

interface Prefs {
  dark: boolean;
  scale: string;
}

function loadPrefs(): Prefs {
  try {
    return { dark: false, scale: "page-width", ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? "{}") };
  } catch {
    return { dark: false, scale: "page-width" };
  }
}

function savePrefs(prefs: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Remembered for this session only.
  }
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Lets the editor ask the viewer to show a position (forward SyncTeX). */
export const pdfBridge: { show: ((page: number, rects: Rect[]) => void) | null } = { show: null };

/** Jumps from a source line to the matching place in the PDF. */
export async function syncToPdf(file: string, line: number): Promise<boolean> {
  const project = useWorkspace.getState().project?.path;
  const document = shownDocument(useCompile.getState());
  if (!project || !document || !pdfBridge.show) return false;
  const hit = await invoke<{ page: number; rects: Rect[] } | null>("synctex_forward", { path: project, document, file, line });
  if (!hit) return false;
  pdfBridge.show(hit.page, hit.rects);
  return true;
}

/** The PDF of the last compile, or the one asked for since, under its toolbar. */
export function PdfViewer() {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const pdfViewer = useRef<PDFViewer | null>(null);
  const eventBus = useRef<EventBus | null>(null);
  const doc = useRef<pdfjs.PDFDocumentProxy | null>(null);
  const loadId = useRef(0);
  /** The project and document whose PDF is on screen. */
  const shownKey = useRef("");
  const findInput = useRef<HTMLInputElement>(null);

  const result = useCompile((s) => s.result);
  const earlier = useCompile((s) => s.earlier);
  const shown = useCompile(shownDocument);
  const pdfPath = result ? result.pdfPath : earlier?.path;
  const compiling = useCompile((s) => s.compiling);
  const project = useWorkspace((s) => s.project?.path);
  const [prefs, setPrefs] = useState(loadPrefs);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [scale, setScale] = useState(prefs.scale);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<{ current: number; total: number } | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  const updatePrefs = (patch: Partial<Prefs>) =>
    setPrefs((p) => {
      const next = { ...p, ...patch };
      savePrefs(next);
      return next;
    });

  // Create the pdf.js viewer once.
  useEffect(() => {
    const container = containerRef.current!;
    const bus = new EventBus();
    const linkService = new PDFLinkService({ eventBus: bus });
    const findController = new PDFFindController({ eventBus: bus, linkService });
    const viewer = new PDFViewer({
      container,
      viewer: viewerRef.current!,
      eventBus: bus,
      linkService,
      findController,
      removePageBorders: false,
    });
    linkService.setViewer(viewer);
    pdfViewer.current = viewer;
    eventBus.current = bus;

    bus.on("pagechanging", (e: { pageNumber: number }) => setPage(e.pageNumber));
    bus.on("scalechanging", (e: { presetValue?: string; scale: number }) => setScale(e.presetValue ?? String(e.scale)));
    bus.on("updatefindmatchescount", (e: { matchesCount: { current: number; total: number } }) => setMatches(e.matchesCount));
    bus.on("updatefindcontrolstate", (e: { matchesCount: { current: number; total: number } }) => setMatches(e.matchesCount));

    pdfBridge.show = (pageNumber, rects) => showLocation(viewer, pageNumber, rects);
    // "Fit width" and "Fit page" stay true as the side bar, the chat or the panel come and go.
    let frame = 0;
    const fit = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const scale = viewer.currentScaleValue;
        if (doc.current && container.clientWidth > 0 && scale && Number.isNaN(Number(scale))) viewer.currentScaleValue = scale;
      });
    });
    fit.observe(container);
    return () => {
      fit.disconnect();
      cancelAnimationFrame(frame);
      pdfBridge.show = null;
      void doc.current?.loadingTask.destroy();
      doc.current = null;
    };
  }, []);

  // Load the PDF after every compile that produced one, keeping the view.
  useEffect(() => {
    const viewer = pdfViewer.current;
    const container = containerRef.current;
    if (!viewer || !container) return;
    // Another project's or document's PDF must not stay up under this one's
    // name. (A failed compile keeps its own last good PDF on screen.)
    const key = `${project}\n${shown}`;
    if (doc.current && shownKey.current !== key) {
      loadId.current++;
      viewer.setDocument(null as unknown as pdfjs.PDFDocumentProxy);
      (viewer as unknown as { linkService: PDFLinkService }).linkService.setDocument(null);
      void doc.current.loadingTask.destroy();
      doc.current = null;
      setPages(0);
      setLoading(false);
    }
    shownKey.current = key;
    if (!project || !pdfPath) return;
    const id = ++loadId.current;
    const keep = doc.current
      ? { scale: viewer.currentScaleValue, top: container.scrollTop, left: container.scrollLeft }
      : { scale: prefs.scale, top: 0, left: 0 };

    setLoading(true);
    (async () => {
      try {
        const bytes = await invoke<ArrayBuffer>("read_pdf", { path: project, pdf: pdfPath });
        const next = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise;
        if (id !== loadId.current) {
          void next.loadingTask.destroy();
          return;
        }
        const previous = doc.current;
        const restore = () => {
          viewer.currentScaleValue = keep.scale;
          container.scrollTop = keep.top;
          container.scrollLeft = keep.left;
        };
        eventBus.current!.on("pagesinit", restore, { once: true });
        viewer.setDocument(next);
        (viewer as unknown as { linkService: PDFLinkService }).linkService.setDocument(next);
        doc.current = next;
        setPages(next.numPages);
        setError(null);
        void previous?.loadingTask.destroy();
        // The start page shows the main document, whatever else gets built.
        if (result?.status === "success" && shown === useWorkspace.getState().project?.mainDocument) void saveThumbnail(project, next);
      } catch (err) {
        if (id === loadId.current) setError(errorText(err));
      } finally {
        if (id === loadId.current) setLoading(false);
      }
    })();
    // A new result object means a new compile, even if the path is the same.
  }, [result, earlier, project]);

  // Run the search as the query changes.
  useEffect(() => {
    if (!findOpen) return;
    eventBus.current?.dispatch("find", {
      source: null,
      type: "",
      query,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: false,
      matchDiacritics: false,
    });
    if (!query) setMatches(null);
  }, [query, findOpen]);

  const findAgain = (previous: boolean) =>
    eventBus.current?.dispatch("find", {
      source: null,
      type: "again",
      query,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: previous,
      matchDiacritics: false,
    });

  const closeFind = () => {
    setFindOpen(false);
    setQuery("");
    eventBus.current?.dispatch("findbarclose", { source: null });
  };

  const setZoom = (value: string) => {
    if (!pdfViewer.current) return;
    pdfViewer.current.currentScaleValue = value;
    updatePrefs({ scale: value });
  };

  const zoomBy = (steps: number) => {
    const viewer = pdfViewer.current;
    if (!viewer) return;
    if (steps > 0) viewer.increaseScale({ steps });
    else viewer.decreaseScale({ steps: -steps });
  };

  // Double-click a spot in the PDF to jump to its source line (inverse SyncTeX).
  const onDoubleClick = async (e: React.MouseEvent) => {
    const viewer = pdfViewer.current;
    const pageEl = (e.target as HTMLElement).closest<HTMLElement>(".page");
    if (!viewer || !pageEl || !project || !shown) return;
    const pageNumber = Number(pageEl.dataset.pageNumber);
    const view = viewer.getPageView(pageNumber - 1);
    const box = view.div.getBoundingClientRect();
    const [px, py] = view.viewport.convertToPdfPoint(e.clientX - box.left, e.clientY - box.top);
    const [left, , , top] = view.viewport.viewBox;
    try {
      const hit = await invoke<{ file: string; line: number } | null>("synctex_inverse", {
        path: project,
        document: shown,
        page: pageNumber,
        x: px - left,
        y: top - py,
      });
      if (hit) await revealSource(hit.file, hit.line);
      else flash("No source position found here. Compile again if the PDF is out of date.");
    } catch (err) {
      flash(errorText(err));
    }
  };

  const syncCursor = async () => {
    const ws = useWorkspace.getState();
    if (!ws.active || !ws.cursor) return flash("Put the cursor in a .tex file first.");
    try {
      if (!(await syncToPdf(ws.active, ws.cursor.line))) flash(shown ? `That line has no position in the PDF of ${baseName(shown)}.` : "Compile first to find your place in the PDF.");
    } catch (err) {
      flash(errorText(err));
    }
  };

  const flash = (text: string) => {
    setHint(text);
    setTimeout(() => setHint((h) => (h === text ? null : h)), 3500);
  };

  // External links open in the browser; the app window never navigates away.
  const onClickCapture = (e: React.MouseEvent) => {
    const link = (e.target as HTMLElement).closest<HTMLAnchorElement>("a[href]");
    if (!link) return;
    const href = link.getAttribute("href") ?? "";
    if (/^(https?|mailto):/i.test(href)) {
      e.preventDefault();
      e.stopPropagation();
      void openUrl(href);
    }
  };

  const knownZoom = ZOOMS.some(([v]) => v === scale);
  const more: MenuItem[] = [
    {
      label: prefs.dark ? "Show in light colours" : "Show in dark colours",
      icon: <Glyph name="color-mode" />,
      onSelect: () => updatePrefs({ dark: !prefs.dark }),
    },
  ];
  if (pdfPath && project) more.push({ label: "Save PDF as…", icon: <Glyph name="save-as" />, onSelect: () => void savePdfCopy(project, shown, pdfPath) });
  if (pdfPath) more.push({ label: "Open in your PDF app", icon: <Glyph name="link-external" />, onSelect: () => void openPath(pdfPath) });

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(e) => {
        if (e.ctrlKey && e.key.toLowerCase() === "f") {
          e.preventDefault();
          setFindOpen(true);
          setTimeout(() => findInput.current?.select(), 0);
        }
      }}
    >
      <div role="toolbar" aria-label="PDF" className="flex h-9 shrink-0 items-center gap-0.5 border-b border-border px-2 text-sm">
        <input
          aria-label="Page number"
          value={page}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (n >= 1 && n <= pages && pdfViewer.current) pdfViewer.current.currentPageNumber = n;
          }}
          className="h-7 w-8 rounded-sm border border-transparent bg-transparent text-center tabular-nums hover:border-border-strong focus:border-border-strong focus:bg-input"
        />
        <span className="pr-1.5 whitespace-nowrap text-muted tabular-nums">/ {pages || "–"}</span>
        <IconButton label="Zoom out" icon="zoom-out" onClick={() => zoomBy(-1)} />
        <select
          aria-label="Zoom"
          title="Zoom"
          value={knownZoom ? scale : "custom"}
          onChange={(e) => setZoom(e.target.value)}
          className="h-7 w-[74px] rounded-sm bg-transparent px-0.5 hover:bg-surface-2"
        >
          {!knownZoom && <option value="custom">{Math.round(Number(scale) * 100)}%</option>}
          {ZOOMS.map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
        <IconButton label="Zoom in" icon="zoom-in" onClick={() => zoomBy(1)} />
        <IconButton label="Show the cursor's position in the PDF (Ctrl+Alt+J)" icon="target" onClick={() => void syncCursor()} />
        <IconButton
          label="Find in PDF (Ctrl+F)"
          icon="search"
          pressed={findOpen}
          onClick={() => {
            if (findOpen) return closeFind();
            setFindOpen(true);
            setTimeout(() => findInput.current?.focus(), 0);
          }}
        />
        <span className="flex-1" />
        {loading && <Loader2 size={14} className="shrink-0 animate-spin text-muted" aria-label="Loading the PDF" />}
        <Menu items={more} trigger={({ open, toggle }) => <IconButton label="More PDF actions" icon="ellipsis" aria-haspopup="menu" aria-expanded={open} onClick={toggle} />} />
      </div>

      {findOpen && (
        <div role="search" className="flex h-[34px] shrink-0 items-center gap-0.5 border-b border-border px-1.5">
          <input
            ref={findInput}
            autoFocus
            value={query}
            aria-label="Find in PDF"
            placeholder="Find in PDF"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") findAgain(e.shiftKey);
              if (e.key === "Escape") closeFind();
            }}
            className={`${inputClass} min-w-0 flex-1`}
          />
          <span aria-live="polite" className="min-w-16 shrink-0 text-center text-xs text-muted tabular-nums">
            {query ? (matches?.total ? `${matches.current} of ${matches.total}` : "No results") : ""}
          </span>
          <IconButton label="Previous match" icon="arrow-up" onClick={() => findAgain(true)} />
          <IconButton label="Next match" icon="arrow-down" onClick={() => findAgain(false)} />
          <IconButton label="Close find" icon="close" onClick={closeFind} />
        </div>
      )}

      <div className="relative min-h-0 flex-1 bg-pdf-bg">
        <div
          ref={containerRef}
          onDoubleClick={(e) => void onDoubleClick(e)}
          onClickCapture={onClickCapture}
          onWheel={(e) => {
            if (!e.ctrlKey) return;
            e.preventDefault();
            zoomBy(e.deltaY < 0 ? 1 : -1);
          }}
          tabIndex={0}
          className={`texo-pdf absolute inset-0 overflow-auto outline-none ${prefs.dark ? "texo-pdf-dark" : ""}`}
        >
          <div ref={viewerRef} className="pdfViewer" />
        </div>
        {!pdfPath && (
          <p className="absolute inset-x-0 top-0 p-5 text-sm text-muted">{compiling ? "Compiling…" : "The PDF shows here after a successful compile (Ctrl+Enter)."}</p>
        )}
        {error && (
          <p role="alert" className="absolute inset-x-0 top-0 flex gap-2 border-b border-border bg-bg px-3.5 py-2 text-sm">
            <Glyph name="error" className="mt-px text-danger" />
            <span>Couldn't show the PDF: {error}</span>
          </p>
        )}
        {hint && (
          <p role="status" className="texo-toast absolute inset-x-4 bottom-4 mx-auto w-fit rounded-lg bg-raised px-3 py-1.5 text-sm shadow-[var(--shadow-pop)]">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

/** Scrolls to a SyncTeX position and briefly highlights it. */
function showLocation(viewer: PDFViewer, pageNumber: number, rects: Rect[]) {
  const view = viewer.getPageView(pageNumber - 1);
  if (!view) return;
  const [left, , , top] = view.viewport.viewBox;
  const first = rects[0];
  viewer.scrollPageIntoView({
    pageNumber,
    // XYZ destinations use PDF coordinates (origin bottom-left); leave a margin above.
    destArray: [null, { name: "XYZ" }, left + Math.max(0, first.x - 20), top - first.y + 60, null],
    allowNegativeOffset: true,
  });
  for (const r of rects) {
    // Two corners in PDF space (origin bottom-left) to CSS pixels on the page.
    const [x1, y1] = view.viewport.convertToViewportPoint(left + r.x, top - r.y);
    const [x2, y2] = view.viewport.convertToViewportPoint(left + r.x + r.width, top - r.y - r.height);
    const mark = document.createElement("div");
    mark.className = "texo-sync-mark";
    Object.assign(mark.style, {
      left: `${Math.min(x1, x2)}px`,
      top: `${Math.min(y1, y2)}px`,
      width: `${Math.abs(x2 - x1)}px`,
      height: `${Math.abs(y2 - y1)}px`,
    });
    view.div.appendChild(mark);
    setTimeout(() => mark.remove(), 2200);
  }
}

/** Asks where to save a copy of the document's latest PDF, then copies it there. */
async function savePdfCopy(project: string, document: string | null, pdfPath: string) {
  const stem = (pdfPath.split(/[\\/]/).pop() ?? "document").replace(/\.pdf$/i, "");
  const dest = await saveDialog({
    title: "Save PDF as",
    defaultPath: `${stem}.pdf`,
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  });
  if (!dest) return;
  try {
    await api.savePdfAs(project, document, dest);
    toast(`PDF saved to ${dest.split(/[\\/]/).pop()}`);
  } catch (err) {
    toast(errorText(err), "error");
  }
}

/** Renders page 1 small and stores it as the project's dashboard thumbnail. */
async function saveThumbnail(project: string, doc: pdfjs.PDFDocumentProxy) {
  try {
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: THUMB_WIDTH / page.view[2] });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvas, viewport }).promise;
    await api.saveThumbnail(project, canvas.toDataURL("image/png"));
  } catch {
    // A missing thumbnail only affects the dashboard grid.
  }
}
