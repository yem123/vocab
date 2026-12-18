import React, { useState, useEffect, useRef } from "react";
import { FileText, PlayCircle } from "lucide-react";
import PdfLibrary from "../media/PdfLibrary";
import PdfReader from "../media/PdfReader";
import VideosScreen from "./VideosScreen";
import { PDFS } from "virtual:media-pdfs";

export default function MediaScreen({ videos, onVideoAdded }) {
  const [tab, setTab] = useState("pdfs"); // pdfs | videos
  const [reader, setReader] = useState(null);
  const savedScroll = useRef(0);
  const wasOpen = useRef(false);

  // The phone's back button closes the reader instead of leaving the app
  useEffect(() => {
    const onPop = () => setReader(null);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const openReader = (pdf) => {
    savedScroll.current = window.scrollY;
    window.history.pushState({ pdfReader: true }, "");
    setReader(pdf);
  };

  const closeReader = () => {
    if (window.history.state?.pdfReader) window.history.back();
    else setReader(null);
  };

  // Back in the list: return to the same scroll position
  useEffect(() => {
    if (reader) {
      wasOpen.current = true;
      return;
    }
    if (wasOpen.current) {
      wasOpen.current = false;
      requestAnimationFrame(() =>
        window.scrollTo({
          top: savedScroll.current,
          left: 0,
          behavior: "instant",
        }),
      );
    }
  }, [reader]);

  const tabs = [
    { id: "pdfs", label: "PDFs", icon: FileText, count: PDFS.length },
    { id: "videos", label: "Videos", icon: PlayCircle, count: videos.length },
  ];

  return (
    <div className="flex-1 flex flex-col">
      {/* Kept mounted while reading, so folders, search and scroll are not lost */}
      <div className={reader ? "hidden" : "flex-1 flex flex-col"}>
        <div className="px-6 pt-2 space-y-3">
          <div className="bg-[#f4f6f4] border border-[#e5eae6] rounded-2xl p-5">
            <span className="font-sans text-[10px] uppercase font-bold tracking-wider text-[#637368]">
              Lernmaterial
            </span>
            <h2 className="text-xl font-serif text-[#2c302e] mt-1">Media</h2>
            <p className="font-sans text-xs text-[#637368] mt-1 leading-relaxed">
              Bücher als PDF und Videos an einem Ort.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-1 p-1 bg-[#f4f3ef] rounded-xl font-sans text-xs">
            {tabs.map(({ id, label, icon: Icon, count }) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`flex items-center justify-center gap-1.5 py-2 rounded-lg font-semibold transition-all ${
                  tab === id
                    ? "bg-white text-[#2c302e] shadow-sm"
                    : "text-[#637368] hover:text-[#2c302e]"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
                <span
                  className={`min-w-[18px] px-1 rounded-full text-[10px] leading-[18px] ${
                    tab === id ? "bg-[#2c302e] text-white" : "bg-[#e2e7e3]"
                  }`}
                >
                  {count}
                </span>
              </button>
            ))}
          </div>
        </div>

        {tab === "pdfs" ? (
          <div className="px-6 pt-3">
            <PdfLibrary onOpen={openReader} />
          </div>
        ) : (
          <VideosScreen videos={videos} onVideoAdded={onVideoAdded} />
        )}
      </div>

      {reader && (
        <PdfReader key={reader.url} pdf={reader} onClose={closeReader} />
      )}
    </div>
  );
}
