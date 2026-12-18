import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import "pdfjs-dist/legacy/web/pdf_viewer.css";
import {
  ArrowLeft,
  Bookmark,
  List,
  Sun,
  BookOpen,
  Moon,
  Minus,
  Plus,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  ExternalLink,
} from "lucide-react";
import PdfReaderPanel from "./PdfReaderPanel";
import {
  getProgress,
  saveProgress,
  getBookmarks,
  saveBookmarks,
  getReaderPrefs,
  saveReaderPrefs,
} from "../../utils/pdfStore";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const THEMES = ["paper", "sepia", "night"];
const THEME = {
  paper: {
    label: "Papier",
    icon: Sun,
    stage: "#e9e6df",
    filter: "none",
    bar: "bg-white text-[#2c302e] border-[#e8e5e0]",
    muted: "text-[#8a928e]",
    hover: "hover:bg-[#f4f3ef]",
  },
  sepia: {
    label: "Sepia",
    icon: BookOpen,
    stage: "#e3d8bd",
    filter: "sepia(0.5) saturate(0.9) brightness(0.96)",
    bar: "bg-[#f3ead3] text-[#4a3f26] border-[#dccfae]",
    muted: "text-[#8a7d5c]",
    hover: "hover:bg-[#eadfc2]",
  },
  night: {
    label: "Nacht",
    icon: Moon,
    stage: "#121413",
    filter: "invert(0.92) hue-rotate(180deg)",
    bar: "bg-[#1d201f] text-[#e6e8e6] border-[#2c302e]",
    muted: "text-[#8a928e]",
    hover: "hover:bg-[#2c302e]",
  },
};

const ZOOM_MIN = 0.6;
const ZOOM_MAX = 4;
const clampZoom = (z) =>
  Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100));
const dist = (t) =>
  Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

const flattenOutline = (items, depth = 0) =>
  items.flatMap((i) => [
    { title: i.title || "–", dest: i.dest, depth },
    ...flattenOutline(i.items || [], depth + 1),
  ]);

export default function PdfReader({ pdf, onClose }) {
  const src = `${import.meta.env.BASE_URL}${pdf.url}`;
  const title = pdf.name.replace(/_+/g, " ").trim();
  const saved = useMemo(() => getProgress(pdf.url), [pdf.url]);

  const [theme, setTheme] = useState(() => getReaderPrefs().theme || "paper");
  const [doc, setDoc] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [total, setTotal] = useState(saved?.total || 0);
  const [page, setPage] = useState(saved?.page || 1);
  const [zoom, setZoom] = useState(saved?.zoom || 1);
  const [dragPage, setDragPage] = useState(null);
  const [loadPct, setLoadPct] = useState(0);
  const [error, setError] = useState("");
  const [rendering, setRendering] = useState(false);
  const [focus, setFocus] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelTab, setPanelTab] = useState("outline");
  const [outline, setOutline] = useState([]);
  const [marks, setMarks] = useState(() => getBookmarks(pdf.url));
  const [stageW, setStageW] = useState(0);
  const [jumping, setJumping] = useState(false);
  const [jumpValue, setJumpValue] = useState("");
  const [resumeNote, setResumeNote] = useState(
    saved?.page > 1 ? saved.page : null,
  );
  const [searchState, setSearchState] = useState({
    query: "",
    running: false,
    done: 0,
    results: [],
    finished: false,
  });

  const stageRef = useRef(null);
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const textRef = useRef(null);
  const renderIdRef = useRef(0);
  const renderTaskRef = useRef(null);
  const textLayerRef = useRef(null);
  const textCacheRef = useRef(new Map());
  const searchTokenRef = useRef(0);
  const touchRef = useRef(null);
  const pinchRef = useRef(null);

  const T = THEME[theme];

  // ---- Load the document
  useEffect(() => {
    let cancelled = false;
    setError("");
    setDoc(null);
    const task = pdfjsLib.getDocument({ url: src, disableAutoFetch: true });
    task.onProgress = ({ loaded, total: t }) => {
      if (t) setLoadPct(Math.round((loaded / t) * 100));
    };
    task.promise
      .then(async (d) => {
        if (cancelled) return;
        setDoc(d);
        setTotal(d.numPages);
        setPage((p) => Math.min(Math.max(1, p), d.numPages));
        try {
          const raw = await d.getOutline();
          if (!cancelled && raw) setOutline(flattenOutline(raw));
        } catch {
          /* no outline */
        }
      })
      .catch((e) => {
        if (!cancelled)
          setError(e?.message || "PDF konnte nicht geladen werden.");
      });
    return () => {
      cancelled = true;
      task.destroy();
    };
  }, [src, attempt]);

  // ---- Width of the reading area
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStageW(el.clientWidth));
    ro.observe(el);
    setStageW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  // ---- Draw the current page (canvas + selectable text)
  useEffect(() => {
    if (!doc || !stageW) return;
    const myId = ++renderIdRef.current;
    setRendering(true);

    (async () => {
      const pg = await doc.getPage(page);
      if (myId !== renderIdRef.current) return;

      const base = pg.getViewport({ scale: 1 });
      const fit = (stageW - 16) / base.width;
      const scale = fit * zoom;
      const cssViewport = pg.getViewport({ scale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const renderViewport = pg.getViewport({ scale: scale * dpr });

      // Draw off screen first, so the visible page never flashes blank
      const off = document.createElement("canvas");
      off.width = Math.floor(renderViewport.width);
      off.height = Math.floor(renderViewport.height);

      renderTaskRef.current?.cancel();
      const task = pg.render({
        canvasContext: off.getContext("2d"),
        viewport: renderViewport,
      });
      renderTaskRef.current = task;
      await task.promise;
      if (myId !== renderIdRef.current || !canvasRef.current) return;

      const canvas = canvasRef.current;
      canvas.width = off.width;
      canvas.height = off.height;
      canvas.style.width = `${Math.floor(cssViewport.width)}px`;
      canvas.style.height = `${Math.floor(cssViewport.height)}px`;
      canvas.getContext("2d").drawImage(off, 0, 0);
      if (wrapRef.current) wrapRef.current.style.transform = "";

      // Selectable text (copy words from the book)
      const textDiv = textRef.current;
      const wrap = wrapRef.current;
      textLayerRef.current?.cancel();
      textDiv.replaceChildren();
      wrap.style.setProperty("--scale-factor", String(cssViewport.scale));
      wrap.style.setProperty("--total-scale-factor", String(cssViewport.scale));
      wrap.style.setProperty("--user-unit", "1");
      textDiv.style.width = canvas.style.width;
      textDiv.style.height = canvas.style.height;
      try {
        const tl = new pdfjsLib.TextLayer({
          textContentSource: pg.streamTextContent(),
          container: textDiv,
          viewport: cssViewport,
        });
        textLayerRef.current = tl;
        await tl.render();
      } catch {
        /* text selection not available for this page */
      }
      if (myId === renderIdRef.current) pg.cleanup();
    })()
      .catch((e) => {
        if (e?.name !== "RenderingCancelledException")
          console.error("PDF render failed", e);
      })
      .finally(() => {
        if (myId === renderIdRef.current) setRendering(false);
      });

    return () => {
      renderTaskRef.current?.cancel();
    };
  }, [doc, page, zoom, stageW]);

  // Warm up the next page
  useEffect(() => {
    if (doc && page < total) doc.getPage(page + 1).catch(() => {});
  }, [doc, page, total]);

  // Remember where I stopped
  useEffect(() => {
    if (!total) return;
    saveProgress(pdf.url, { page, total, zoom });
  }, [page, total, zoom, pdf.url]);

  useEffect(() => {
    stageRef.current?.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [page]);

  useEffect(() => {
    saveReaderPrefs({ theme });
  }, [theme]);

  useEffect(() => {
    if (!resumeNote) return;
    const t = setTimeout(() => setResumeNote(null), 2600);
    return () => clearTimeout(t);
  }, [resumeNote]);

  // Lock the page behind the reader; clean up on close
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
      searchTokenRef.current++;
      renderTaskRef.current?.cancel();
      textLayerRef.current?.cancel();
    };
  }, []);

  // ---- Navigation helpers
  const goTo = useCallback(
    (n) => setPage(Math.min(Math.max(1, Number(n) || 1), total || 1)),
    [total],
  );
  const next = useCallback(
    () => setPage((p) => Math.min(p + 1, total || p)),
    [total],
  );
  const prev = useCallback(() => setPage((p) => Math.max(1, p - 1)), []);
  const zoomBy = useCallback((d) => setZoom((z) => clampZoom(z + d)), []);

  useEffect(() => {
    const onKey = (e) => {
      const tag = e.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (panelOpen) {
        if (e.key === "Escape") setPanelOpen(false);
        return;
      }
      if (e.key === "PageDown") next();
      else if (e.key === "PageUp") prev();
      else if (e.key === "ArrowRight" && zoom <= 1.05) next();
      else if (e.key === "ArrowLeft" && zoom <= 1.05) prev();
      else if (e.key === "+" || e.key === "=") zoomBy(0.25);
      else if (e.key === "-") zoomBy(-0.25);
      else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panelOpen, zoom, next, prev, zoomBy, onClose]);

  const commitSlider = () => {
    if (dragPage != null) {
      setPage(dragPage);
      setDragPage(null);
    }
  };

  // ---- Touch: swipe to turn pages, pinch to zoom
  const onTouchStart = (e) => {
    if (e.touches.length === 2) {
      pinchRef.current = { d0: dist(e.touches), r: 1 };
      touchRef.current = null;
      return;
    }
    if (e.touches.length === 1 && !pinchRef.current) {
      touchRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        t: Date.now(),
      };
    }
  };

  const onTouchMove = (e) => {
    const p = pinchRef.current;
    if (p && e.touches.length === 2 && wrapRef.current) {
      const r = Math.min(
        ZOOM_MAX / zoom,
        Math.max(ZOOM_MIN / zoom, dist(e.touches) / p.d0),
      );
      p.r = r;
      wrapRef.current.style.transformOrigin = "top center";
      wrapRef.current.style.transform = `scale(${r})`;
    }
  };

  const onTouchEnd = (e) => {
    const p = pinchRef.current;
    if (p) {
      if (e.touches.length < 2) {
        pinchRef.current = null;
        const target = clampZoom(zoom * p.r);
        if (target === zoom || Math.abs(p.r - 1) < 0.03) {
          if (wrapRef.current) wrapRef.current.style.transform = "";
        } else {
          setZoom(target); // the preview scale is cleared after the new render
        }
      }
      return;
    }
    const s = touchRef.current;
    touchRef.current = null;
    if (!s || zoom > 1.05) return;
    if (window.getSelection()?.toString()) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - s.x;
    const dy = t.clientY - s.y;
    if (
      Math.abs(dx) > 60 &&
      Math.abs(dx) > Math.abs(dy) * 2 &&
      Date.now() - s.t < 700
    ) {
      if (dx < 0) next();
      else prev();
    }
  };

  // ---- Page text (bookmarks + search)
  const getPageText = useCallback(
    async (n) => {
      if (textCacheRef.current.has(n)) return textCacheRef.current.get(n);
      const pg = await doc.getPage(n);
      const c = await pg.getTextContent();
      const s = c.items
        .map((i) => i.str)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      textCacheRef.current.set(n, s);
      return s;
    },
    [doc],
  );

  // ---- Bookmarks
  const updateMarks = (m) => {
    setMarks(m);
    saveBookmarks(pdf.url, m);
  };
  const isMarked = marks.some((m) => m.page === page);
  const toggleBookmark = async () => {
    if (isMarked) {
      updateMarks(marks.filter((m) => m.page !== page));
      return;
    }
    let label = "";
    try {
      label = (await getPageText(page)).slice(0, 80);
    } catch {
      /* no text on this page */
    }
    updateMarks(
      [...marks, { page, label, createdAt: Date.now() }].sort(
        (a, b) => a.page - b.page,
      ),
    );
  };

  // ---- Search inside the PDF
  const runSearch = async (query) => {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!doc || terms.length === 0) return;
    const token = ++searchTokenRef.current;
    setSearchState({
      query,
      running: true,
      done: 0,
      results: [],
      finished: false,
    });
    const results = [];
    for (let n = 1; n <= total; n++) {
      if (token !== searchTokenRef.current) return;
      let text = "";
      try {
        text = await getPageText(n);
      } catch {
        /* skip unreadable page */
      }
      const lower = text.toLowerCase();
      if (terms.every((t) => lower.includes(t))) {
        const at = lower.indexOf(terms[0]);
        const start = Math.max(0, at - 40);
        results.push({
          page: n,
          snippet: `${start > 0 ? "…" : ""}${text.slice(start, at + 90)}…`,
        });
      }
      if (n % 5 === 0) {
        setSearchState({
          query,
          running: true,
          done: n,
          results: [...results],
          finished: false,
        });
      }
      if (results.length >= 200) break;
    }
    if (token === searchTokenRef.current) {
      setSearchState({
        query,
        running: false,
        done: total,
        results,
        finished: true,
      });
    }
  };

  const cancelSearch = () => {
    searchTokenRef.current++;
    setSearchState((s) => ({ ...s, running: false, finished: true }));
  };

  // ---- Table of contents
  const goOutline = async (item) => {
    try {
      let dest = item.dest;
      if (typeof dest === "string") dest = await doc.getDestination(dest);
      if (Array.isArray(dest)) {
        const ref = dest[0];
        const idx =
          typeof ref === "object" && ref !== null
            ? await doc.getPageIndex(ref)
            : ref;
        goTo(Number(idx) + 1);
        setPanelOpen(false);
      }
    } catch {
      /* destination could not be resolved */
    }
  };

  const cycleTheme = () =>
    setTheme((t) => THEMES[(THEMES.indexOf(t) + 1) % THEMES.length]);

  const ThemeIcon = T.icon;
  const iconBtn = `p-2 rounded-lg transition-colors ${T.hover} disabled:opacity-30`;

  return (
    <div className="fixed inset-0 z-50 flex justify-center bg-[#0e100f]">
      <div
        className="relative w-full max-w-3xl h-full flex flex-col"
        style={{ background: T.stage }}
      >
        {/* Top bar */}
        {!focus && (
          <div
            className={`shrink-0 border-b ${T.bar}`}
            style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
          >
            <div className="h-12 flex items-center gap-1 px-2">
              <button
                type="button"
                onClick={onClose}
                className={`flex items-center gap-1.5 pl-2 pr-3 py-2 rounded-full font-sans text-xs font-semibold ${T.hover}`}
              >
                <ArrowLeft className="w-4 h-4" /> Zurück
              </button>
              <p className="flex-1 min-w-0 truncate text-center font-serif text-sm">
                {title}
              </p>
              <button
                type="button"
                onClick={toggleBookmark}
                disabled={!doc}
                title={
                  isMarked ? "Lesezeichen entfernen" : "Lesezeichen setzen"
                }
                className={`${iconBtn} ${isMarked ? "text-amber-500" : ""}`}
              >
                <Bookmark
                  className="w-4 h-4"
                  fill={isMarked ? "currentColor" : "none"}
                />
              </button>
              <button
                type="button"
                onClick={() => setPanelOpen(true)}
                disabled={!doc}
                title="Inhalt, Lesezeichen, Suche"
                className={iconBtn}
              >
                <List className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={cycleTheme}
                title={`Darstellung: ${T.label}`}
                className={iconBtn}
              >
                <ThemeIcon className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Reading area */}
        <div
          ref={stageRef}
          className="relative flex-1 min-h-0 overflow-auto"
          style={{ touchAction: "pan-x pan-y" }}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          onDoubleClick={() => setZoom((z) => (z > 1.05 ? 1 : 2))}
        >
          <div className="min-h-full w-max min-w-full flex items-start justify-center p-2">
            <div
              ref={wrapRef}
              className="relative shadow-lg"
              style={{ lineHeight: 0 }}
            >
              <canvas
                ref={canvasRef}
                className="block"
                style={{ filter: T.filter }}
              />
              <div ref={textRef} className="textLayer" />
            </div>
          </div>

          {!doc && !error && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 pointer-events-none">
              <div className="w-8 h-8 rounded-full border-2 border-[#b8c2bc] border-t-[#435249] animate-spin" />
              <p className={`font-sans text-xs ${T.muted}`}>
                PDF wird geladen… {loadPct > 0 ? `${loadPct}%` : ""}
              </p>
            </div>
          )}

          {error && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
              <p className="font-sans text-sm text-rose-500">{error}</p>
              <div className="flex gap-2 font-sans text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setAttempt((a) => a + 1)}
                  className="bg-[#435249] text-white px-4 py-2 rounded-full"
                >
                  Erneut versuchen
                </button>
                <a
                  href={src}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 bg-white text-[#2c302e] border border-[#e8e5e0] px-4 py-2 rounded-full"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Neuer Tab
                </a>
              </div>
            </div>
          )}

          {rendering && doc && (
            <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#435249] animate-pulse" />
          )}
        </div>

        {resumeNote && (
          <div className="absolute top-16 left-1/2 -translate-x-1/2 z-20 font-sans text-xs font-semibold bg-[#2c302e] text-white px-3.5 py-1.5 rounded-full shadow-lg">
            Weiter bei Seite {resumeNote}
          </div>
        )}

        {focus && (
          <button
            type="button"
            onClick={() => setFocus(false)}
            title="Leisten anzeigen"
            className="absolute top-2 right-2 z-20 p-2 rounded-full bg-black/50 text-white"
            style={{ marginTop: "env(safe-area-inset-top, 0px)" }}
          >
            <Minimize2 className="w-4 h-4" />
          </button>
        )}

        {/* Bottom bar */}
        {!focus && (
          <div
            className={`shrink-0 border-t ${T.bar}`}
            style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
          >
            <div className="px-4 pt-2">
              <input
                type="range"
                min={1}
                max={total || 1}
                value={dragPage ?? page}
                disabled={!total}
                onChange={(e) => setDragPage(Number(e.target.value))}
                onPointerUp={commitSlider}
                onPointerCancel={commitSlider}
                onTouchEnd={commitSlider}
                onKeyUp={commitSlider}
                className="w-full accent-[#435249]"
                aria-label="Seite"
              />
            </div>
            <div className="flex items-center justify-between gap-1 px-2 pb-2">
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={prev}
                  disabled={page <= 1}
                  className={iconBtn}
                  title="Vorherige Seite"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>

                {jumping ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      goTo(jumpValue);
                      setJumping(false);
                    }}
                  >
                    <input
                      type="number"
                      inputMode="numeric"
                      autoFocus
                      min={1}
                      max={total}
                      value={jumpValue}
                      onChange={(e) => setJumpValue(e.target.value)}
                      onBlur={() => setJumping(false)}
                      className="w-16 text-center font-sans text-xs bg-white text-[#2c302e] border border-[#b8c2bc] rounded-lg py-1.5 focus:outline-none"
                    />
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setJumpValue(String(dragPage ?? page));
                      setJumping(true);
                    }}
                    disabled={!total}
                    title="Zu Seite springen"
                    className={`px-2 py-2 rounded-lg font-sans text-xs font-semibold tabular-nums ${T.hover}`}
                  >
                    {dragPage ?? page} / {total || "–"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={next}
                  disabled={page >= total}
                  className={iconBtn}
                  title="Nächste Seite"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              </div>

              <div className="flex items-center">
                <button
                  type="button"
                  onClick={() => zoomBy(-0.25)}
                  disabled={zoom <= ZOOM_MIN}
                  className={iconBtn}
                  title="Verkleinern"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  title="Seitenbreite"
                  className={`px-1.5 py-2 rounded-lg font-sans text-xs font-semibold tabular-nums ${T.hover}`}
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => zoomBy(0.25)}
                  disabled={zoom >= ZOOM_MAX}
                  className={iconBtn}
                  title="Vergrößern"
                >
                  <Plus className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setFocus(true)}
                  className={iconBtn}
                  title="Vollbild-Lesen"
                >
                  <Maximize2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        )}

        <PdfReaderPanel
          open={panelOpen}
          onClose={() => setPanelOpen(false)}
          tab={panelTab}
          setTab={setPanelTab}
          night={theme === "night"}
          outline={outline}
          onOutlineClick={goOutline}
          bookmarks={marks}
          currentPage={page}
          onGoPage={(n) => {
            goTo(n);
            setPanelOpen(false);
          }}
          onRemoveBookmark={(n) =>
            updateMarks(marks.filter((m) => m.page !== n))
          }
          searchState={searchState}
          onSearch={runSearch}
          onCancelSearch={cancelSearch}
        />
      </div>
    </div>
  );
}
