// src/Layout.jsx
import { useEffect, useState } from "react";
import { invalidateSessionCache } from "./hooks/useCurrentUser";
import { Outlet, useNavigate } from "react-router-dom";
import { WifiOff } from "lucide-react";
import Sidebar from "./components/Sidebar";
import NotificationBell from "./components/NotificationBell";
import "./App.css";

export default function Layout() {
  const [impersonating, setImpersonating] = useState(null); // { original_username }
  const [offline, setOffline] = useState(!navigator.onLine);
  const navigate = useNavigate();

  useEffect(() => {
    const goOffline = () => setOffline(true);
    const goOnline  = () => setOffline(false);
    window.addEventListener("offline", goOffline);
    window.addEventListener("online",  goOnline);
    return () => {
      window.removeEventListener("offline", goOffline);
      window.removeEventListener("online",  goOnline);
    };
  }, []);

  // Cmd/Ctrl+K → Privacy Chat
  useEffect(() => {
    function onKeyDown(e) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        navigate("/chat");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate]);

  useEffect(() => {
    function checkSession() {
      fetch("/api/session", { credentials: "include" })
        .then((r) => r.ok ? r.json() : null)
        .then((data) => {
          if (data?.is_impersonating) {
            setImpersonating({ original_username: data.original_username });
          } else {
            setImpersonating(null);
          }
        })
        .catch(() => {});
    }
    checkSession();
    window.addEventListener("risk-updated", checkSession); // also sent when the signed-in user changes
    return () => window.removeEventListener("risk-updated", checkSession);
  }, []);

  async function exitImpersonation() {
    await fetch("/api/admin/impersonate/exit", { method: "POST", credentials: "include" });
    invalidateSessionCache();
    navigate("/admin/users");
  }

  return (
    <div className="app-shell">
      <Sidebar />

      <div className="app-main">
        {impersonating && (
          <div className="impersonation-banner">
            <span>
              Viewing as another user — logged in as{" "}
              <strong>{impersonating.original_username}</strong>
            </span>
            <button className="impersonation-exit" onClick={exitImpersonation}>
              Exit impersonation
            </button>
          </div>
        )}

        {offline && (
          <div className="offline-banner">
            <WifiOff size={15} />
            <span>You're offline — some features may not work</span>
          </div>
        )}

        <header className="layout-header">
          <NotificationBell />
        </header>

        <main className="layout-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
