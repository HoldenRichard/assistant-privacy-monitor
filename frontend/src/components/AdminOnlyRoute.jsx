// src/components/AdminOnlyRoute.jsx
// Redirects non-admin users to /dashboard without flashing admin content.
// Backend still enforces authorization — this is a UX guard only.

import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import Loading from "./Loading.jsx";

export default function AdminOnlyRoute({ children }) {
  const [status, setStatus] = useState("loading"); // "loading" | "ok" | "deny"

  useEffect(() => {
    fetch("/api/session", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.user?.is_admin) setStatus("ok");
        else setStatus("deny");
      })
      .catch(() => setStatus("deny"));
  }, []);

  if (status === "loading") return <Loading />;
  if (status === "deny") return <Navigate to="/dashboard" replace />;
  return children;
}
