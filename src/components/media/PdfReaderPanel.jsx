import React, { useState } from "react";
import { X, Bookmark, List, Search, ChevronRight } from "lucide-react";

export default function PdfReaderPanel({
  open,
  onClose,
  tab,
  setTab,
  night,
  outline,
  onOutlineClick,
  bookmarks,
  currentPage,
  onGoPage,
  onRemoveBookmark,
  searchState,
  onSearch,
  onCancelSearch,
}) {
  const [q, setQ] = useState(searchState.query || "");
  if (!open) return null;

  const surface = night
    ? "bg-[#1d201f] text-[#e6e8e6]"
    : "bg-white text-[#2c302e]";
  const line = night ? "border-[#2c302e]" : "border-[#e8e5e0]";
  const row = night ? "hover:bg-[#2c302e]" : "hover:bg-[#f4f6f4]";
  const input = night
    ? "bg-[#121413] border-[#2c302e] text-white placeholder:text-[#6b726e]"
    : "bg-[#f9f9f7] border-[#e8e5e0] placeholder:text-[#9ea6a1]";

  const tabs = [
    { id: "outline", label: "Inhalt", icon: List, count: outline.length },
    {
      id: "marks",
      label: "Lesezeichen",
      icon: Bookmark,
      count: bookmarks.length,
    },
    { id: "search", label: "Suche", icon: Search },
  ];

  return (
    <div className="absolute inset-0 z-40 flex flex-col justify-end">
      <button
        type="button"
        aria-label="Schließen"
        onClick={onClose}
        className="absolute inset-0 bg-black/40"
      />
      <div
        className={`relative max-h-[75%] flex flex-col rounded-t-2xl shadow-2xl ${surface}`}
      >
        <div
          className={`flex items-center gap-1 px-3 pt-3 pb-2 border-b ${line}`}
        >
          <div className="flex-1 flex gap-1 overflow-x-auto no-scrollbar font-sans text-xs">
            {tabs.map(({ id, label, icon: Icon, count }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full font-semibold shrink-0 transition-colors ${
                  tab === id
                    ? "bg-[#435249] text-white"
                    : night
                      ? "bg-[#2c302e] text-[#b8c2bc]"
                      : "bg-[#f4f3ef] text-[#637368]"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
                {count > 0 && <span className="opacity-70">{count}</span>}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`p-2 rounded-lg ${row}`}
            aria-label="Schließen"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-y-auto flex-1 min-h-0 pb-4">
          {/* Table of contents */}
          {tab === "outline" &&
            (outline.length === 0 ? (
              <p className="px-4 py-8 text-center font-sans text-sm text-[#8a928e]">
                Dieses PDF hat kein Inhaltsverzeichnis.
              </p>
            ) : (
              outline.map((item, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => onOutlineClick(item)}
                  className={`w-full flex items-center justify-between gap-2 text-left pr-4 py-2.5 font-serif text-sm ${row}`}
                  style={{ paddingLeft: 16 + Math.min(item.depth, 3) * 14 }}
                >
                  <span
                    className={`min-w-0 ${item.depth === 0 ? "font-semibold" : ""}`}
                  >
                    {item.title}
                  </span>
                  <ChevronRight className="w-4 h-4 shrink-0 text-[#8a928e]" />
                </button>
              ))
            ))}

          {/* Bookmarks */}
          {tab === "marks" &&
            (bookmarks.length === 0 ? (
              <p className="px-4 py-8 text-center font-sans text-sm text-[#8a928e]">
                Noch keine Lesezeichen. Tippe oben auf das Lesezeichen-Symbol.
              </p>
            ) : (
              bookmarks.map((m) => (
                <div
                  key={m.page}
                  className={`flex items-center gap-1 pr-2 ${row} ${
                    m.page === currentPage
                      ? night
                        ? "bg-[#2c302e]"
                        : "bg-[#e9efea]"
                      : ""
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onGoPage(m.page)}
                    className="flex-1 min-w-0 text-left px-4 py-2.5"
                  >
                    <p className="font-sans text-xs font-bold text-[#526859]">
                      Seite {m.page}
                    </p>
                    {m.label && (
                      <p className="font-serif text-sm truncate mt-0.5">
                        {m.label}
                      </p>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveBookmark(m.page)}
                    title="Entfernen"
                    className="p-2 rounded-lg text-[#8a928e] hover:text-rose-500"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))
            ))}

          {/* Search */}
          {tab === "search" && (
            <div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  onSearch(q);
                }}
                className="flex gap-2 px-4 py-3"
              >
                <input
                  type="text"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Im PDF suchen..."
                  className={`flex-1 min-w-0 font-sans border rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-[#637368] ${input}`}
                />
                <button
                  type="submit"
                  disabled={!q.trim()}
                  className="shrink-0 bg-[#435249] text-white px-4 rounded-xl font-sans text-xs font-semibold disabled:opacity-40"
                >
                  Suchen
                </button>
              </form>

              {searchState.running && (
                <div className="px-4 pb-2 flex items-center justify-between font-sans text-xs text-[#8a928e]">
                  <span>Suche… Seite {searchState.done}</span>
                  <button
                    type="button"
                    onClick={onCancelSearch}
                    className="font-semibold text-[#526859]"
                  >
                    Abbrechen
                  </button>
                </div>
              )}

              {searchState.finished && searchState.results.length === 0 && (
                <p className="px-4 py-6 text-center font-sans text-sm text-[#8a928e]">
                  Nichts gefunden. Gescannte PDFs ohne Text lassen sich nicht
                  durchsuchen.
                </p>
              )}

              {searchState.results.length > 0 && (
                <p className="px-4 pb-1 font-sans text-[11px] text-[#8a928e]">
                  {searchState.results.length} Seiten gefunden
                </p>
              )}

              {searchState.results.map((r) => (
                <button
                  key={r.page}
                  type="button"
                  onClick={() => onGoPage(r.page)}
                  className={`w-full text-left px-4 py-2.5 ${row}`}
                >
                  <p className="font-sans text-xs font-bold text-[#526859]">
                    Seite {r.page}
                  </p>
                  <p className="font-serif text-sm mt-0.5 line-clamp-2">
                    {r.snippet}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
