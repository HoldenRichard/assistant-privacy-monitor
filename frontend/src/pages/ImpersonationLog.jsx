// src/pages/ImpersonationLog.jsx — Admin: list of all impersonation audit events

import { useEffect, useState } from "react";
import { Shield } from "lucide-react";
import { apiGet } from "../api/client";
import Loading from "../components/Loading";

function formatTs(ts) {
  if (!ts) return "—";
  try { return new Date(ts.includes("T") ? ts : ts.replace(" ", "T") + "Z").toLocaleString(); } catch { return ts; }
}

export default function ImpersonationLog() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    apiGet("/api/admin/impersonation-log")
      .then((data) => setRows(Array.isArray(data) ? data : []))
      .catch((e) => setError(e.message || "Failed to load"))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <Loading />;

  return (
    <div className="admin-page">
      <header className="admin-page-header">
        <Shield size={22} className="admin-page-icon" />
        <div>
          <h1 className="admin-page-title">Impersonation Log</h1>
          <p className="admin-page-subtitle">All admin account access events, most recent first.</p>
        </div>
      </header>

      {error && <p className="admin-error-msg">{error}</p>}

      {rows.length === 0 ? (
        <p style={{ color: "var(--text-muted)", fontSize: "0.875rem" }}>No impersonation events recorded yet.</p>
      ) : (
        <table className="admin-table">
          <thead>
            <tr>
              <th>When</th>
              <th>Target user</th>
              <th>Message</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.notif_id}>
                <td style={{ whiteSpace: "nowrap", color: "var(--text-muted)", fontSize: "0.8rem" }}>
                  {formatTs(r.created_at)}
                </td>
                <td>
                  <a href={`/admin/users/${r.user_id}`} style={{ color: "var(--accent)", textDecoration: "none", fontWeight: 600 }}>
                    {r.username}
                  </a>
                </td>
                <td style={{ fontSize: "0.85rem", color: "var(--text-primary)" }}>{r.message}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
