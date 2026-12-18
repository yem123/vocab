const K = (kind, url) => `lexis_pdf_${kind}:${url}`;

const read = (key, fallback) => {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v ?? fallback;
  } catch {
    return fallback;
  }
};

const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked */
  }
};

export const getProgress = (url) => read(K("progress", url), null);
export const saveProgress = (url, data) =>
  write(K("progress", url), { ...data, updatedAt: Date.now() });

export const getBookmarks = (url) => {
  const v = read(K("marks", url), []);
  return Array.isArray(v) ? v : [];
};
export const saveBookmarks = (url, marks) => write(K("marks", url), marks);

export const getReaderPrefs = () => read("lexis_pdf_prefs", { theme: "paper" });
export const saveReaderPrefs = (prefs) => write("lexis_pdf_prefs", prefs);
