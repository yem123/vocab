import { SORT_OPTIONS } from "../../utils/sortWords";

export default function SortBar({ sortMode, setSortMode }) {
  return (
    <div className="flex items-center gap-2 overflow-x-auto no-scrollbar font-sans text-xs">
      {SORT_OPTIONS.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          onClick={() => setSortMode(id)}
          className={`px-3.5 py-1.5 rounded-full font-medium transition-all shrink-0 ${
            sortMode === id
              ? "bg-[#435249] text-white shadow-sm"
              : "bg-[#f4f6f4] text-[#637368] hover:bg-[#e2e7e3]"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
