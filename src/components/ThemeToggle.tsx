"use client";

import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";

type Theme = "light" | "dark";

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme | null>(null);
  useEffect(() => setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark"), []);

  const flip = () => {
    const next: Theme = theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("countersign:theme", next);
    } catch {
      /* private browsing: the choice lasts for this visit */
    }
    setTheme(next);
  };

  return (
    <button onClick={flip} className="grid size-9 place-items-center rounded-lg border border-line text-muted hover:border-seal hover:text-paper" aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}>
      {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
    </button>
  );
}
