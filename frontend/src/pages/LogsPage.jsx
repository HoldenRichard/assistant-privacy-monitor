import usePageTitle from "../hooks/usePageTitle.js";
// src/pages/LogsPage.jsx
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { apiGet, apiDelete } from "../api/client";
import ConfirmModal from "../components/ConfirmModal";
import Loading from "../components/Loading";
import { downloadCSV, todayISO } from "../utils/downloadCSV";
import "../admin/admin-base.css";
import "../admin/admin-page.css";
import "../admin/admin-table.css";

function formatTimestamp(ts) {
  if (!ts) return "No timestamp";
  if (ts.includes(" ")) return ts;
  try {
    const cleaned = ts.replace("T", " ");
    return cleaned.split(".")[0];
  } catch {
    return ts;
  }
}

/** Safely formats log details:
 * - If string → return
 * - If JSON → pretty print
 * - Else → "—"
 */
function formatDetails(details) {
  if (!details) return "—";

  // Already a clean string?
  if (typeof details === "string") {
    try {
      const maybeJson = JSON.parse(details);
      if (typeof maybeJson === "object") {
        return JSON.stringify(maybeJson, null, 2);
      }
      return details;
    } catch {
      return details;
    }
  }

  // Object / Array → pretty JSON
  if (typeof details === "object") {
    try {
      return JSON.stringify(details, null, 2);
    } catch {
      return String(details);
    }
  }

  return String(details);
}

const PAGE_SIZE = 25;

export default function LogsPage() {
  usePageTitle("Admin — Logs");
  const [logs, setLogs] = useState(null);
  const [total, setTotal] = useState(0);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [expanded, setExpanded] = useState({});
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);

  async function load() {
    const { rows, total } = await apiGet("/api/logs?limit=500");
    setLogs(rows);
    setTotal(total);
  }

  useEffect(() => {
    load();
  }, []);

  function toggleExpand(id) {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  const handleDelete = (logId) => setConfirmId(logId);

  async function handleConfirmedDelete() {
    const logId = confirmId;
    setConfirmId(null);
    setDeletingId(logId);
    try {
      const res = await apiDelete(`/api/logs/${logId}`);
      if (res && res.error) {
        toast.error(res.error);
      } else {
        toast.success("Log entry deleted.");
        setSelected((prev) => { const s = new Set(prev); s.delete(logId); return s; });
      }
      await load();
    } catch {
      toast.error("Could not delete log entry.");
    } finally {
      setDeletingId(null);
    }
  }

  async function handleBulkDelete() {
    setConfirmBulk(false);
    setBulkDeleting(true);
    try {
      const res = await fetch("/api/logs/bulk-delete", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [...selected] }),
      });
      const json = await res.json();
      if (!res.ok) { toast.error(json.error || "Bulk delete failed."); return; }
      toast.success(`Deleted ${json.deleted} log${json.deleted === 1 ? "" : "s"}.`);
      setSelected(new Set());
      await load();
    } catch {
      toast.error("Could not complete bulk delete.");
    } finally {
      setBulkDeleting(false);
    }
  }

  function toggleSelect(id) {
    setSelected((prev) => {
      const s = new Set(prev);
      s.has(id) ? s.delete(id) : s.add(id);
      return s;
    });
  }

  function togglePageAll() {
    const pageIds = pageLogs.map((l) => l.log_id);
    const allSelected = pageIds.every((id) => selected.has(id));
    setSelected((prev) => {
      const s = new Set(prev);
      pageIds.forEach((id) => allSelected ? s.delete(id) : s.add(id));
      return s;
    });
  }

  if (logs === null) return <Loading />;

  const filtered = search.trim()
    ? logs.filter((l) => {
        const q = search.toLowerCase();
        return (
          String(l.log_id).includes(q) ||
          (l.event_type || "").toLowerCase().includes(q) ||
          (l.details || "").toLowerCase().includes(q) ||
          String(l.user_id || "").includes(q)
        );
      })
    : logs;

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageLogs = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const pageIds = pageLogs.map((l) => l.log_id);
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const somePageSelected = pageIds.some((id) => selected.has(id));

  return (
    <section className="admin-page">
      <ConfirmModal
        isOpen={confirmId !== null}
        title="Delete log entry?"
        message="This action cannot be undone."
        confirmLabel="Delete"
        onConfirm={handleConfirmedDelete}
        onCancel={() => setConfirmId(null)}
        danger
      />
      <ConfirmModal
        isOpen={confirmBulk}
        title={`Delete ${selected.size} log${selected.size === 1 ? "" : "s"}?`}
        message="All selected log entries and their associated flags will be permanently removed."
        confirmLabel={`Delete ${selected.size}`}
        onConfirm={handleBulkDelete}
        onCancel={() => setConfirmBulk(false)}
        danger
      />
      <header className="admin-page-header">
        <h1 className="admin-page-title">Interaction Logs</h1>
        <p className="admin-page-subtitle">
          Full audit trail of assistant, user, and app activity.
        </p>
      </header>

      <div className="admin-section">
        <div className="admin-section-header">
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div>
              <h2 className="admin-section-title">All events</h2>
              <p className="admin-section-subtitle">
                {filtered.length !== logs.length
                  ? `${filtered.length} of ${logs.length} logs match.`
                  : `Showing ${logs.length} log${logs.length === 1 ? "" : "s"}.`}
                {total > logs.length && ` These are the newest of ${total}.`}
                {totalPages > 1 && ` Page ${safePage} of ${totalPages}.`}
              </p>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              {selected.size > 0 && (
                <button
                  className="admin-btn admin-btn--danger admin-btn--sm"
                  onClick={() => setConfirmBulk(true)}
                  disabled={bulkDeleting}
                >
                  {bulkDeleting ? "Deleting…" : `Delete selected (${selected.size})`}
                </button>
              )}
              <button
                className="admin-btn admin-btn--sm"
                onClick={() =>
                  downloadCSV(
                    `logs-${todayISO()}.csv`,
                    ["log_id", "event_type", "details", "user_id", "app_id", "timestamp"],
                    filtered
                  )
                }
              >
                Export CSV
              </button>
            </div>
          </div>
          <input
            className="admin-search-input"
            type="search"
            placeholder="Search by ID, event, user…"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          />
        </div>

        {logs.length === 0 ? (
          <p className="admin-empty-state">No logs recorded yet.</p>
        ) : (
          <div className="admin-table-wrapper">
            <table className="admin-table admin-table--compact">
              <thead>
                <tr>
                  <th style={{ width: 32 }}>
                    <input
                      type="checkbox"
                      checked={allPageSelected}
                      ref={(el) => { if (el) el.indeterminate = somePageSelected && !allPageSelected; }}
                      onChange={togglePageAll}
                      aria-label="Select all on page"
                    />
                  </th>
                  <th>ID</th>
                  <th>Event</th>
                  <th>Details</th>
                  <th>User</th>
                  <th>App</th>
                  <th>Timestamp</th>
                  <th />
                </tr>
              </thead>

              <tbody>
                {pageLogs.map((log) => {
                  const pretty = formatDetails(log.details);
                  const isJsonBlock = pretty.includes("{") || pretty.includes("[");
                  const isExpanded = expanded[log.log_id];

                  return (
                    <tr key={log.log_id} className={selected.has(log.log_id) ? "admin-row--selected" : ""}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selected.has(log.log_id)}
                          onChange={() => toggleSelect(log.log_id)}
                          aria-label={`Select log ${log.log_id}`}
                        />
                      </td>
                      <td className="admin-cell-id">{log.log_id}</td>
                      <td className="admin-cell-mono">{log.event_type}</td>

                      {/* DETAILS CELL */}
                      <td>
                        <div className="log-details-cell">
                          {isJsonBlock ? (
                            <>
                              <pre
                                className={`log-details-pre ${
                                  isExpanded ? "expanded" : "collapsed"
                                }`}
                              >
                                {pretty}
                              </pre>

                              <button
                                className="admin-btn admin-btn--xs admin-btn--ghost"
                                onClick={() => toggleExpand(log.log_id)}
                              >
                                {isExpanded ? "Collapse" : "Expand"}
                              </button>
                            </>
                          ) : (
                            <span>{pretty}</span>
                          )}
                        </div>
                      </td>

                      <td>{log.user_id}</td>
                      <td>{log.app_id ?? "—"}</td>
                      <td>{formatTimestamp(log.timestamp)}</td>

                      <td className="admin-cell-actions">
                        <button
                          className="admin-btn admin-btn--danger admin-btn--xs"
                          disabled={deletingId === log.log_id}
                          onClick={() => handleDelete(log.log_id)}
                        >
                          {deletingId === log.log_id ? "Deleting…" : "Delete"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="admin-pagination">
            <button
              className="admin-btn admin-btn--xs"
              disabled={safePage === 1}
              onClick={() => setPage((p) => p - 1)}
            >
              ← Prev
            </button>
            <span className="admin-pagination-info">
              {safePage} / {totalPages}
            </span>
            <button
              className="admin-btn admin-btn--xs"
              disabled={safePage === totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next →
            </button>
          </div>
        )}
      </div>

      {/* INLINE STYLES JUST FOR THIS PAGE (keeps things clean) */}
      <style>{`
        .log-details-cell {
          max-width: 360px;
        }

        .log-details-pre {
          background: rgba(255,255,255,0.05);
          padding: 6px 8px;
          border-radius: 6px;
          font-size: 0.75rem;
          white-space: pre-wrap;
          overflow: hidden;
          margin: 0 0 4px;
          max-height: 48px;
          transition: max-height 0.2s ease-out;
        }

        .log-details-pre.expanded {
          max-height: 500px;
        }

        .admin-btn--ghost {
          background: transparent;
          border: 1px solid rgba(148,163,184,0.4);
          color: #cbd5e1;
        }

        .admin-btn--ghost:hover {
          background: rgba(148,163,184,0.15);
        }
      `}</style>
    </section>
  );
}
