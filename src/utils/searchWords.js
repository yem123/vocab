
export const searchTerms = (query = "") =>
  query.toLowerCase().split(/\s+/).filter(Boolean);

export const matchesSearch = (item, terms) => {
  if (terms.length === 0) return true;
  const text = `${item.word || ""} ${item.translation || ""}`.toLowerCase();
  return terms.every((t) => text.includes(t));
};