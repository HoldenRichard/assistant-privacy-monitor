// src/components/NotificationBell.jsx
import { useState, useEffect, useRef } from "react";
import { Bell } from "lucide-react";
import { apiGet, apiPost } from "../api/client";
import "./NotificationBell.css";

function formatRelative(ts) {
  if (!ts) return "";
  const d = new Date(ts.includes("T") ? ts : ts.replace(" ", "T") + "Z");
  const diff = Date.now() - d.getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export default function NotificationBell() {
  const [unreadList, setUnreadList] = useState([]);
  const [allList, setAllList] = useState([]);
  const [tab, setTab] = useState("unread"); // "unread" | "all"
  const [allLoaded, setAllLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [pulse, setPulse] = useState(false);
  const prevUnreadCount = useRef(0);
  const ref = useRef(null);

  function fetchUnread() {
    apiGet("/api/notifications")
      .then((data) => {
        const list = Array.isArray(data) ? data : [];
        setUnreadList(list);
        const newCount = list.filter((n) => !n.read).length;
        if (!open && newCount > prevUnreadCount.current) setPulse(true);
        prevUnreadCount.current = newCount;
      })
      .catch(() => {});
  }

  useEffect(() => {
    fetchUnread();
    const interval = setInterval(fetchUnread, 60_000);
    return () => clearInterval(interval);
  }, []);

  // Load full history lazily when "All" tab is first opened
  function openAllTab() {
    setTab("all");
    if (allLoaded) return;
    apiGet("/api/notifications?all=1")
      .then((data) => {
        setAllList(Array.isArray(data) ? data : []);
        setAllLoaded(true);
      })
      .catch(() => {});
  }

  // Close on outside click or Escape key
  useEffect(() => {
    function handleMouse(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    function handleKey(e) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", handleMouse);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleMouse);
      document.removeEventListener("keydown", handleKey);
    };
  }, []);

  const unread = unreadList.filter((n) => !n.read).length;

  function dismiss(notifId) {
    apiPost("/api/notifications/read", { notif_ids: [notifId] }).catch(() => {});
    setUnreadList((prev) =>
      prev.map((n) => (n.notif_id === notifId ? { ...n, read: 1 } : n))
    );
    setAllList((prev) =>
      prev.map((n) => (n.notif_id === notifId ? { ...n, read: 1 } : n))
    );
  }

  function dismissAll() {
    const ids = unreadList.filter((n) => !n.read).map((n) => n.notif_id);
    if (!ids.length) return;
    apiPost("/api/notifications/read", { notif_ids: ids }).catch(() => {});
    setUnreadList((prev) => prev.map((n) => ({ ...n, read: 1 })));
    setAllList((prev) => prev.map((n) => ({ ...n, read: 1 })));
  }

  const displayList = tab === "all" ? allList : unreadList;

  return (
    <div className="notif-bell-wrap" ref={ref}>
      <button
        className={`notif-bell-btn ${pulse ? "notif-bell-btn--pulse" : ""}`}
        onClick={() => { setOpen((o) => !o); setPulse(false); }}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        aria-expanded={open}
        aria-haspopup="true"
      >
        <Bell size={18} />
        {unread > 0 && (
          <span className="notif-badge" aria-live="polite" aria-atomic="true">{unread > 9 ? "9+" : unread}</span>
        )}
      </button>

      {open && (
        <div className="notif-dropdown" role="region" aria-label="Notifications panel">
          <div className="notif-dropdown-header">
            <div className="notif-tabs">
              <button
                className={`notif-tab ${tab === "unread" ? "notif-tab--active" : ""}`}
                onClick={() => setTab("unread")}
              >
                Unread {unread > 0 && <span className="notif-tab-count">{unread}</span>}
              </button>
              <button
                className={`notif-tab ${tab === "all" ? "notif-tab--active" : ""}`}
                onClick={openAllTab}
              >
                All
              </button>
            </div>
            {tab === "unread" && unread > 0 && (
              <button className="notif-mark-all" onClick={dismissAll}>
                Mark all read
              </button>
            )}
          </div>

          {displayList.length === 0 ? (
            <p className="notif-empty">
              {tab === "all" && !allLoaded ? "Loading…" : "No notifications yet."}
            </p>
          ) : (
            <ul className="notif-list">
              {displayList.slice(0, 40).map((n) => (
                <li
                  key={n.notif_id}
                  className={`notif-item ${n.read ? "notif-item--read" : ""}`}
                >
                  <div className="notif-item-body">
                    <span className="notif-item-type">{n.type}</span>
                    <p className="notif-item-msg">{n.message}</p>
                    <span className="notif-item-ts">{formatRelative(n.created_at)}</span>
                  </div>
                  {!n.read && (
                    <button
                      className="notif-dismiss"
                      onClick={() => dismiss(n.notif_id)}
                      title="Dismiss"
                    >
                      ✕
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
