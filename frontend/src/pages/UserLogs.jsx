import usePageTitle from "../hooks/usePageTitle.js";
import logger from "../utils/logger.js";
// src/pages/UserLogs.jsx
// User-facing view of INTERACTION_LOG entries
// Now with friendly formatting for app-analysis JSON logs.

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { useCurrentUser } from "../hooks/useCurrentUser";
import { apiGet, apiDelete } from "../api/client";
import ConfirmModal from "../components/ConfirmModal";
import Loading from "../components/Loading";
import "./UserCollections.css";

// Try to parse details as JSON analysis payload.
// Returns null if it's just a plain string.
function parseAnalysisDetails(raw) {
  if (!raw || typeof raw !== "string") return null;

  try {
    const obj = JSON.parse(raw);

    if (!obj || typeof obj !== "object") return null;

    // Heuristic: only treat as analysis if it has at least these fields
    if (!obj.display_name && !obj.slug && obj.risk_score == null) return null;

    return obj;
  } catch {
    return null;
  }
}

function riskLevelClass(level) {
  switch ((level || "").toLowerCase()) {
    case "low":
      return "pill-risk-low";
    case "medium":
      return "pill-risk-medium";
    case "high":
      return "pill-risk-high";
    default:
      return "pill-risk-unknown";
  }
}

export default function UserLogs() {
  usePageTitle("Activity Logs");
  const { user, loading: sessionLoading } = useCurrentUser();

  const [logs, setLogs] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState(null);

  const loadLogs = async (userId) => {
    setError(null);
    try {
      const res = await apiGet(`/api/logs/user/${userId}`);
      setLogs(res || []);
    } catch (err) {
      logger.error("Failed to load logs:", err);
      setError("Could not load your activity logs. Try refreshing.");
      setLogs([]);
    }
  };

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) return;
    loadLogs(user.user_id);
  }, [user, sessionLoading]);

  const handleDelete = (logId) => setConfirmId(logId);

  const handleConfirmedDelete = async () => {
    const logId = confirmId;
    setConfirmId(null);
    setDeletingId(logId);
    try {
      await apiDelete(`/api/logs/${logId}`);
      toast.success("Log entry deleted.");
      loadLogs(user.user_id);
    } catch (err) {
      logger.error("Failed to delete log:", err);
      toast.error("Could not delete that log entry.");
    } finally {
      setDeletingId(null);
    }
  };

  if (sessionLoading || logs === null) {
    return <Loading />;
  }

  const renderDetails = (log) => {
    const parsed = parseAnalysisDetails(log.details);

    if (!parsed) {
      return log.details ? (
        <p className="user-card-body-muted">{log.details}</p>
      ) : null;
    }

    const appName =
      parsed.display_name ||
      parsed.app?.display_name ||
      parsed.slug ||
      "Unknown app";

    const riskScore = parsed.risk_score ?? parsed.risk?.score;
    const riskLevel =
      parsed.risk_level ?? parsed.risk?.level ?? parsed.risk?.overall_level;

    const trackers = Array.isArray(parsed.trackers) ? parsed.trackers : [];
    const practices = Array.isArray(parsed.practices) ? parsed.practices : [];

    return (
      <div className="log-analysis">
        <p className="user-card-body-line">
          <span className="user-card-label">Analyzed app:</span> {appName}
        </p>

        {riskScore != null && riskLevel && (
          <div className="log-pill-row">
            <span className={`user-pill ${riskLevelClass(riskLevel)}`}>
              {riskScore} — {riskLevel}
            </span>
          </div>
        )}

        {trackers.length > 0 && (
          <div className="log-analysis-section">
            <p className="user-card-body-muted log-section-title">
              Trackers detected
            </p>
            <ul className="log-bullet-list">
              {trackers.map((t, idx) => (
                <li key={idx}>
                  <span className="log-bullet-main">{t.name}</span>
                  {t.type && (
                    <span className="log-bullet-tag">{t.type}</span>
                  )}
                  {t.risk && (
                    <span
                      className={`log-bullet-tag log-bullet-tag-${t.risk}`}
                    >
                      {t.risk}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {practices.length > 0 && (
          <div className="log-analysis-section">
            <p className="user-card-body-muted log-section-title">
              Data practices
            </p>
            <ul className="log-bullet-list">
              {practices.map((p) => (
                <li key={p.id || p.label}>
                  <span className="log-bullet-main">{p.label}</span>
                  {p.risk && (
                    <span
                      className={`log-bullet-tag log-bullet-tag-${p.risk}`}
                    >
                      {p.risk}
                    </span>
                  )}
                  {p.description && (
                    <span className="log-bullet-description">
                      {p.description}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="user-page user-logs-page">
      <ConfirmModal
        isOpen={confirmId !== null}
        title="Delete log entry?"
        message="This action cannot be undone."
        confirmLabel="Delete"
        onConfirm={handleConfirmedDelete}
        onCancel={() => setConfirmId(null)}
        danger
      />

      <header className="user-page-header">
        <h1 className="user-page-title">Your Activity Logs</h1>
        <p className="user-page-subtitle">
          These entries show how your assistant has been used on your behalf.
        </p>
      </header>

      {error && (
        <div className="user-page-error" style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
          <span>{error}</span>
          <button
            style={{ fontSize: "0.8rem", padding: "4px 12px", borderRadius: "6px", border: "1px solid rgba(255,255,255,0.2)", background: "transparent", color: "inherit", cursor: "pointer" }}
            onClick={() => user && loadLogs(user.user_id)}
          >Retry</button>
        </div>
      )}

      {!error && logs.length > 0 && (
        <div className="user-page-toolbar">
          <input
            className="user-search-input"
            type="search"
            placeholder="Search logs…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      )}

      {!error && logs.length === 0 ? (
        <div className="user-empty-state">
          <svg className="user-empty-icon" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M12 14h24M12 22h16M12 30h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
            <rect x="8" y="8" width="32" height="32" rx="6" stroke="currentColor" strokeWidth="2"/>
          </svg>
          <p className="user-empty-title">No activity logged yet</p>
          <p className="user-empty-body">Once you analyze apps or interact with the assistant, your logs will appear here.</p>
        </div>
      ) : (
        <div className="user-grid">
          {logs.filter((log) => {
            if (!search.trim()) return true;
            const q = search.toLowerCase();
            return (
              String(log.log_id).includes(q) ||
              (log.event_type || "").toLowerCase().includes(q) ||
              (log.action || "").toLowerCase().includes(q) ||
              (log.details || "").toLowerCase().includes(q)
            );
          }).map((log) => (
            <article key={log.log_id} className="user-card log-card">
              <div className="user-card-header">
                <div>
                  <h2 className="user-card-title">Log #{log.log_id}</h2>
                  <p className="user-card-meta">
                    {log.timestamp || "No timestamp"}
                    {log.app_id ? ` · App ID: ${log.app_id}` : ""}
                  </p>
                </div>
              </div>

              {log.action && (
                <p className="user-card-body-line">
                  <span className="user-card-label">Action:</span>{" "}
                  {log.action}
                </p>
              )}

              {renderDetails(log)}

              <div className="user-card-footer">
                <button
                  type="button"
                  className="user-btn user-btn-danger"
                  onClick={() => handleDelete(log.log_id)}
                  disabled={deletingId === log.log_id}
                >
                  {deletingId === log.log_id ? "Deleting..." : "Delete log"}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
