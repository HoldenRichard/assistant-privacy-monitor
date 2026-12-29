// src/hooks/usePageTitle.js
// Sets document.title on mount and restores the default on unmount.
import { useEffect } from "react";

const BASE = "AssIstant";

export default function usePageTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} — ${BASE}` : BASE;
    return () => { document.title = BASE; };
  }, [title]);
}
