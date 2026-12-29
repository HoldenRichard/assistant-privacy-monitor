import { useState, useEffect } from "react";

// Module-level promise cache — only one /api/session fetch fires regardless of
// how many components mount simultaneously. Cache is cleared on page navigation
// by using a module-scoped variable that lives for the tab's lifetime.
const API_BASE = import.meta.env.VITE_API_URL ?? "";

let _sessionPromise = null;

function getSession() {
  if (!_sessionPromise) {
    _sessionPromise = fetch(`${API_BASE}/api/session`, { credentials: "include" })
      .then((r) => r.json())
      .catch(() => null);
  }
  return _sessionPromise;
}

/** Call whenever the signed-in user changes, so nothing keeps showing the last one's data. */
export function invalidateSessionCache() {
  _sessionPromise = null;
  window.dispatchEvent(new CustomEvent("risk-updated"));
}

/**
 * Fetches the currently authenticated user from /api/session.
 * Returns { user, loading } where user is the full user object or null.
 * Deduplicates concurrent fetches via a module-level promise cache.
 */
export function useCurrentUser() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    getSession().then((data) => {
      if (data?.authenticated && data.user) {
        setUser(data.user);
      }
    }).finally(() => setLoading(false));
  }, []);

  return { user, loading };
}
