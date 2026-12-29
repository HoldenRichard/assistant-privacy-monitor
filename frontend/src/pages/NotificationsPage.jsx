import usePageTitle from "../hooks/usePageTitle.js";
// src/pages/NotificationsPage.jsx
import { useEffect, useState } from "react";
import { apiGet, apiPost, apiDelete } from "../api/client";
import { Bell, Check, Trash2, CheckCheck } from "lucide-react";
import toast from "react-hot-toast";
import Loading from "../components/Loading";
import "./NotificationsPage.css";

function relativeTime(iso) {
  if (!iso) return "";
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export default function NotificationsPage() {
  usePageTitle("Notifications");
  const [notifs, setNotifs] = useState([]);
  const [loading, setLoading] = useState(true);

  async function load() {
    try {
      const data = await apiGet("/api/notifications?all=1");
      setNotifs(Array.isArray(data) ? data : []);
    } catch {
      toast.error("Could not load notifications.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  async function markAllRead() {
    await apiPost("/api/notifications/read", {}).catch(() => {});
    setNotifs((prev) => prev.map((n) => ({ ...n, read: 1 })));
    toast.success("All marked as read");
  }

  async function markOne(notif_id) {
    await apiPost("/api/notifications/read", { ids: [notif_id] }).catch(() => {});
    setNotifs((prev) => prev.map((n) => n.notif_id === notif_id ? { ...n, read: 1 } : n));
  }

  async function deleteOne(notif_id) {
    await apiDelete(`/api/notifications/${notif_id}`).catch(() => {});
    setNotifs((prev) => prev.filter((n) => n.notif_id !== notif_id));
  }

  const unreadCount = notifs.filter((n) => !n.read).length;

  if (loading) return <Loading />;

  return (
    <div className="notifs-page">
      <header className="notifs-header">
        <div className="notifs-header-left">
          <div className="notifs-header-icon"><Bell size={20} /></div>
          <div>
            <h1 className="notifs-title">Notifications</h1>
            <p className="notifs-sub">{unreadCount > 0 ? `${unreadCount} unread` : "All caught up"}</p>
          </div>
        </div>
        {unreadCount > 0 && (
          <button className="notifs-mark-all-btn" onClick={markAllRead}>
            <CheckCheck size={15} /> Mark all read
          </button>
        )}
      </header>

      {notifs.length === 0 ? (
        <div className="notifs-empty">
          <Bell size={36} className="notifs-empty-icon" />
          <p className="notifs-empty-title">No notifications yet</p>
          <p className="notifs-empty-sub">System events and alerts will appear here.</p>
        </div>
      ) : (
        <ul className="notifs-list">
          {notifs.map((n) => (
            <li key={n.notif_id} className={`notif-row${n.read ? " notif-row--read" : ""}`}>
              <div className={`notif-dot notif-dot--${n.type || "info"}`} />
              <div className="notif-content">
                <p className="notif-msg">{n.message}</p>
                <span className="notif-time">{relativeTime(n.created_at)}</span>
              </div>
              <div className="notif-actions">
                {!n.read && (
                  <button className="notif-action-btn" title="Mark as read" onClick={() => markOne(n.notif_id)}>
                    <Check size={14} />
                  </button>
                )}
                <button className="notif-action-btn notif-action-btn--danger" title="Delete" onClick={() => deleteOne(n.notif_id)}>
                  <Trash2 size={14} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
