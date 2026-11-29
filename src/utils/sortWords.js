export const SORT_OPTIONS = [
  { id: "default", label: "Standard" },
  { id: "freq-desc", label: "Häufig zuerst" },
  { id: "freq-asc", label: "Selten zuerst" },
];

// Returns a number, or null when the entry has no usable frequency
const freqOf = (w) => {
  const raw =
    typeof w.frequency === "string"
      ? parseFloat(w.frequency.replace(",", "."))
      : w.frequency;
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
};

export const sortWords = (list, mode) => {
  if (mode !== "freq-desc" && mode !== "freq-asc") return list;
  const dir = mode === "freq-desc" ? -1 : 1;
  return [...list].sort((a, b) => {
    const fa = freqOf(a);
    const fb = freqOf(b);
    if (fa === null && fb === null) return 0; // keep original order
    if (fa === null) return 1; // no frequency goes last
    if (fb === null) return -1;
    return (fa - fb) * dir;
  });
};
