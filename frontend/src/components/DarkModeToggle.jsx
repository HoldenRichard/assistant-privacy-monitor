// src/components/DarkModeToggle.jsx
import { Moon, Sun } from "lucide-react";
import { useTheme } from "../hooks/useTheme.js";
import "./DarkModeToggle.css";

export default function DarkModeToggle() {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";

  return (
    <button
      type="button"
      className="dark-toggle"
      onClick={toggleTheme}
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
    >
      <div className="dark-toggle-icon">
        {isDark ? <Moon size={16} /> : <Sun size={16} />}
      </div>
      <span className="dark-toggle-label">
        {isDark ? "Dark mode" : "Light mode"}
      </span>
    </button>
  );
}
