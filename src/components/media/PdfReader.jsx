import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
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

const PAD = 8; // space around the pages
const GAP = 10; // space between pages
const MAX_PIXELS = 8000000; // limits memory per drawn page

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

// One page. It exists only while it is near the screen, so memory stays small.
const PdfPage = React.memo(function PdfPage({
  doc,
  n,
  left,
  top,
  w,
  h,
  scale,
  filter,
  onMeasured,
}) {
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const textRef = useRef(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let task = null;
    let tl = null;

    (async () => {
      const pg = await doc.getPage(n);
      if (cancelled) return;
      const base = pg.getViewport({ scale: 1 });
      onMeasured(n, base.width, base.height);

      const cssViewport = pg.getViewport({ scale });
      let out = scale * Math.min(window.devicePixelRatio || 1, 2);
      const area = base.width * base.height * out * out;
      if (area > MAX_PIXELS) out *= Math.sqrt(MAX_PIXELS / area);
      const rv = pg.getViewport({ scale: out });

      // Draw off screen, then swap: the old image stays until the new one is ready
      const off = document.createElement("canvas");
      off.width = Math.max(1, Math.floor(rv.width));
      off.height = Math.max(1, Math.floor(rv.height));
      task = pg.render({ canvasContext: off.getContext("2d"), viewport: rv });
      await task.promise;
      if (cancelled || !canvasRef.current) return;

      const canvas = canvasRef.current;
      canvas.width = off.width;
      canvas.height = off.height;
      canvas.getContext("2d").drawImage(off, 0, 0);
      setReady(true);

      // Selectable text
      const wrap = wrapRef.current;
      const textDiv = textRef.current;
      if (!wrap || !textDiv) return;
      textDiv.replaceChildren();
      wrap.style.setProperty("--scale-factor", String(cssViewport.scale));
      wrap.style.setProperty("--total-scale-factor", String(cssViewport.scale));
      wrap.style.setProperty("--user-unit", "1");
      try {
        tl = new pdfjsLib.TextLayer({
          textContentSource: pg.streamTextContent(),
          container: textDiv,
          viewport: cssViewport,
        });
        await tl.render();
      } catch {
        /* text selection not available for this page */
      }
    })().catch((e) => {
      if (e?.name !== "RenderingCancelledException")
        console.error("PDF page failed", n, e);
    });

    return () => {
      cancelled = true;
      task?.cancel();
      tl?.cancel();
    };
  }, [doc, n, scale, onMeasured]);

  // Free the page's memory when it leaves the screen area
  useEffect(
    () => () => {
      doc
        .getPage(n)
        .then((p) => p.cleanup())
        .catch(() => {});
    },
    [doc, n],
  );

  return (
    <div
      ref={wrapRef}
      className="absolute shadow-md"
      style={{ left, top, width: w, height: h }}
    >
      <div className="absolute inset-0 bg-white" style={{ filter }} />
      {!ready && (
        <span className="absolute inset-0 flex items-center justify-center font-sans text-xs text-[#9aa19d]">
          Seite {n}
        </span>
      )}
      <canvas
        ref={canvasRef}
        className="absolute inset-0"
        style={{ width: w, height: h, filter }}
      />
      <div ref={textRef} className="textLayer" />
    </div>
  );
});

export default function PdfReader({ pdf, onClose }) {
  const src = `${import.meta.env.BASE_URL}${pdf.url}`;
  const title = pdf.name.replace(/_+/g, " ").trim();
  const saved = useMemo(() => getProgress(pdf.url), [pdf.url]);

  const [theme, setTheme] = useState(() => getReaderPrefs().theme || "paper");
  const [doc, setDoc] = useState(null);
  const [def, setDef] = useState(null); // size of page 1, used for every page until measured
  const [sizes, setSizes] = useState({}); // pages whose size differs from page 1
  const [attempt, setAttempt] = useState(0);
  const [total, setTotal] = useState(saved?.total || 0);
  const [page, setPage] = useState(saved?.page || 1);
  const [zoom, setZoom] = useState(saved?.zoom || 1);
  const [range, setRange] = useState({ from: 1, to: 0 });
  const [dragPage, setDragPage] = useState(null);
  const [loadPct, setLoadPct] = useState(0);
  const [error, setError] = useState("");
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
  const contentRef = useRef(null);
  const textCacheRef = useRef(new Map());
  const searchTokenRef = useRef(0);
  const pinchRef = useRef(null);
  const rafRef = useRef(0);
  const saveTimerRef = useRef(null);
  const lastPosRef = useRef({ page: saved?.page || 1, frac: saved?.frac || 0 });
  const pageRef = useRef(saved?.page || 1);
  const totalRef = useRef(total);
  const zoomRef = useRef(zoom);
  const defRef = useRef(null);
  const layoutRef = useRef(null);

  totalRef.current = total;
  zoomRef.current = zoom;
  defRef.current = def;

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
        const p1 = await d.getPage(1);
        if (cancelled) return;
        const v = p1.getViewport({ scale: 1 });
        setSizes({});
        setDef({ w: v.width, h: v.height });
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

  // ---- Layout: where every page sits (pages are placed, not stacked)
  const fit = def && stageW ? (stageW - PAD * 2) / def.w : 0;
  const scale = fit * zoom;

  const layout = useMemo(() => {
    if (!def || !scale || !total) return null;
    const tops = new Array(total + 2).fill(0);
    const hs = new Array(total + 2).fill(0);
    const ws = new Array(total + 2).fill(0);
    let y = PAD;
    let maxW = def.w * scale;
    for (let n = 1; n <= total; n++) {
      const s = sizes[n] || def;
      tops[n] = y;
      hs[n] = s.h * scale;
      ws[n] = s.w * scale;
      if (ws[n] > maxW) maxW = ws[n];
      y += hs[n] + GAP;
    }
    return {
      tops,
      hs,
      ws,
      width: Math.max(stageW, maxW + PAD * 2),
      height: y - GAP + PAD,
      count: total,
    };
  }, [def, scale, total, sizes, stageW]);
  layoutRef.current = layout;

  const onMeasured = useCallback((n, w, h) => {
    setSizes((prev) => {
      const d = defRef.current;
      const same = d && Math.abs(w - d.w) < 0.5 && Math.abs(h - d.h) < 0.5;
      const cur = prev[n];
      if (same) {
        if (!cur) return prev;
        const { [n]: _drop, ...rest } = prev;
        return rest;
      }
      if (cur && Math.abs(cur.w - w) < 0.5 && Math.abs(cur.h - h) < 0.5)
        return prev;
      return { ...prev, [n]: { w, h } };
    });
  }, []);

  // ---- Remember where I stopped
  const persist = useCallback(() => {
    if (!totalRef.current) return;
    const { page: p, frac } = lastPosRef.current;
    saveProgress(pdf.url, {
      page: p,
      total: totalRef.current,
      zoom: zoomRef.current,
      frac,
    });
  }, [pdf.url]);

  useEffect(() => {
    persist();
  }, [zoom, total, persist]);

  // ---- Which page is on screen, and which pages to draw
  const updatePosition = useCallback(() => {
    const el = stageRef.current;
    const L = layoutRef.current;
    if (!el || !L) return;

    const findAt = (y) => {
      let lo = 1;
      let hi = L.count;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (L.tops[mid] <= y) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    };

    const vh = el.clientHeight;
    const cur = findAt(el.scrollTop + vh * 0.3);
    const frac = Math.min(
      1,
      Math.max(0, (el.scrollTop - L.tops[cur]) / L.hs[cur]),
    );
    lastPosRef.current = { page: cur, frac };
    if (cur !== pageRef.current) {
      pageRef.current = cur;
      setPage(cur);
    }

    const from = findAt(Math.max(0, el.scrollTop - vh * 1.2));
    const to = findAt(el.scrollTop + vh * 2.2);
    setRange((r) => (r.from === from && r.to === to ? r : { from, to }));

    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(persist, 400);
  }, [persist]);

  const onScroll = () => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      updatePosition();
    });
  };

  // Whenever the page size changes (first open, zoom, rotation): go back to the same spot
  useLayoutEffect(() => {
    const el = stageRef.current;
    const L = layoutRef.current;
    if (!el || !L) return;
    const { page: p, frac } = lastPosRef.current;
    const pp = Math.min(Math.max(1, p), L.count);
    el.scrollTop = Math.max(
      0,
      frac === 0 ? L.tops[pp] - PAD : L.tops[pp] + frac * L.hs[pp],
    );
    el.scrollLeft = Math.max(0, (el.scrollWidth - el.clientWidth) / 2);
    if (contentRef.current) contentRef.current.style.transform = "";
    updatePosition();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scale]);

  useEffect(() => {
    stageRef.current?.focus({ preventScroll: true });
  }, [doc]);

  useEffect(() => {
    saveReaderPrefs({ theme });
  }, [theme]);

  useEffect(() => {
    if (!resumeNote) return;
    const t = setTimeout(() => setResumeNote(null), 2600);
    return () => clearTimeout(t);
  }, [resumeNote]);

  // Lock the page behind the reader; save and clean up on close
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
      searchTokenRef.current++;
      cancelAnimationFrame(rafRef.current);
      clearTimeout(saveTimerRef.current);
      persist();
    };
  }, [persist]);

  // ---- Navigation
  const scrollToPage = useCallback((n, behavior = "instant") => {
    const el = stageRef.current;
    const L = layoutRef.current;
    if (!el || !L) return;
    const p = Math.min(Math.max(1, Number(n) || 1), L.count);
    lastPosRef.current = { page: p, frac: 0 };
    pageRef.current = p;
    setPage(p);
    el.scrollTo({ top: Math.max(0, L.tops[p] - PAD), behavior });
  }, []);

  const next = useCallback(
    () => scrollToPage(pageRef.current + 1, "smooth"),
    [scrollToPage],
  );
  const prev = useCallback(
    () => scrollToPage(pageRef.current - 1, "smooth"),
    [scrollToPage],
  );
  const zoomBy = useCallback((d) => setZoom((z) => clampZoom(z + d)), []);

  useEffect(() => {
    const onKey = (e) => {
      const tag = e.target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (panelOpen) {
        if (e.key === "Escape") setPanelOpen(false);
        return;
      }
      if (e.key === "ArrowRight" && zoom <= 1.05) next();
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
      scrollToPage(dragPage);
      setDragPage(null);
    }
  };

  // ---- Pinch to zoom (the preview scales around the middle of the screen)
  const onTouchStart = (e) => {
    if (e.touches.length !== 2) return;
    const el = stageRef.current;
    pinchRef.current = {
      d0: dist(e.touches),
      r: 1,
      ox: el.scrollLeft + el.clientWidth / 2,
      oy: el.scrollTop + el.clientHeight / 2,
    };
  };

  const onTouchMove = (e) => {
    const p = pinchRef.current;
    const c = contentRef.current;
    if (!p || !c || e.touches.length !== 2) return;
    const r = Math.min(
      ZOOM_MAX / zoom,
      Math.max(ZOOM_MIN / zoom, dist(e.touches) / p.d0),
    );
    p.r = r;
    c.style.transformOrigin = `${p.ox}px ${p.oy}px`;
    c.style.transform = `scale(${r})`;
  };

  const onTouchEnd = (e) => {
    const p = pinchRef.current;
    if (!p || e.touches.length >= 2) return;
    pinchRef.current = null;
    const target = clampZoom(zoom * p.r);
    if (target === zoom || Math.abs(p.r - 1) < 0.03) {
      if (contentRef.current) contentRef.current.style.transform = "";
    } else {
      setZoom(target); // the preview is cleared once the new size is laid out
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
        scrollToPage(Number(idx) + 1);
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

  const pageNumbers = [];
  if (layout) {
    for (let n = range.from; n <= Math.min(range.to, total); n++)
      pageNumbers.push(n);
  }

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

        {/* Reading area: one long page you scroll */}
        <div
          ref={stageRef}
          tabIndex={-1}
          onScroll={onScroll}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          onDoubleClick={() => setZoom((z) => (z > 1.05 ? 1 : 2))}
          className="relative flex-1 min-h-0 overflow-auto outline-none"
          style={{ touchAction: "pan-x pan-y" }}
        >
          {layout && (
            <div
              ref={contentRef}
              style={{
                position: "relative",
                width: layout.width,
                height: layout.height,
              }}
            >
              {pageNumbers.map((n) => (
                <PdfPage
                  key={n}
                  doc={doc}
                  n={n}
                  left={(layout.width - layout.ws[n]) / 2}
                  top={layout.tops[n]}
                  w={layout.ws[n]}
                  h={layout.hs[n]}
                  scale={scale}
                  filter={T.filter}
                  onMeasured={onMeasured}
                />
              ))}
            </div>
          )}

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
        </div>

        {resumeNote && (
          <div className="absolute top-16 left-1/2 -translate-x-1/2 z-20 font-sans text-xs font-semibold bg-[#2c302e] text-white px-3.5 py-1.5 rounded-full shadow-lg">
            Weiter bei Seite {resumeNote}
          </div>
        )}

        {/* Page number while reading in full screen */}
        {focus && total > 0 && (
          <span className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 font-sans text-[11px] font-semibold bg-black/55 text-white px-3 py-1 rounded-full tabular-nums pointer-events-none">
            {page} / {total}
          </span>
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
                      scrollToPage(jumpValue);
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
            scrollToPage(n);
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
