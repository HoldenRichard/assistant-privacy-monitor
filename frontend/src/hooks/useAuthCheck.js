import { useEffect, useState } from "react";

export default function useAuthCheck() {
  const [auth, setAuth] = useState({ loading: true, authenticated: false });

  useEffect(() => {
    async function check() {
      try {
        const res = await fetch("/api/session", { credentials: "include" });
        const data = await res.json();
        setAuth({ loading: false, authenticated: !!data.authenticated });
      } catch {
        // Network error or backend down — treat as unauthenticated
        setAuth({ loading: false, authenticated: false });
      }
    }

    check();
  }, []);

  return auth;
}
