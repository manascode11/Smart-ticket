const KEY = "theme";

export const getTheme = () => {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    return "light";
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
};

export const applyTheme = (theme) => {
  document.documentElement.setAttribute("data-theme", theme);
};

export const setTheme = (theme) => {
  try {
    localStorage.setItem(KEY, theme);
  } catch (err) {
    console.error("Could not save theme", err);
  }
  applyTheme(theme);
};

export const initTheme = () => applyTheme(getTheme());