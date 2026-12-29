import { useEffect, useRef, useState } from "react";
import { ThemeContext } from "./hooks/useTheme.js";

function pushThemeToServer(theme) {
  // Read current settings first, then merge, to avoid clobbering other fields
  fetch("/api/user/extension-settings", { credentials: "include" })
    .then((r) => r.ok ? r.json() : {})
    .then((current) => {
      return fetch("/api/user/extension-settings", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...current, theme }),
      });
    })
    .catch(() => {});
}

export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(() => {
    if (typeof window === "undefined") return "light";
    return localStorage.getItem("theme") || "light";
  });
  const initialLoad = useRef(true);

  // On mount: pull server preference and reconcile with localStorage
  useEffect(() => {
    fetch("/api/user/extension-settings", { credentials: "include" })
      .then((r) => r.ok ? r.json() : null)
      .then((data) => {
        if (data?.theme && data.theme !== localStorage.getItem("theme")) {
          setTheme(data.theme);
        }
      })
      .catch(() => {})
      .finally(() => { initialLoad.current = false; });
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-theme", theme);
    localStorage.setItem("theme", theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme((t) => {
      const next = t === "light" ? "dark" : "light";
      pushThemeToServer(next);
      return next;
    });
  };

  const value = { theme, toggleTheme };

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
