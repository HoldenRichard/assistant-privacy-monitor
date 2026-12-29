// src/pages/SnapshotsPage.jsx
import { useEffect, useState } from "react";
import { apiGet } from "../api/client";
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

const PAGE_SIZE = 25;

export default function SnapshotsPage() {
  const [snapshots, setSnapshots] = useState(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    apiGet("/api/snapshots").then((res) => setSnapshots(res || []));
  }, []);

  if (snapshots === null) return <Loading />;

  const filtered = search.trim()
    ? snapshots.filter((s) => {
        const q = search.toLowerCase();
        return (
          String(s.snapshot_id).includes(q) ||
          String(s.user_id).includes(q) ||
          String(s.score ?? "").includes(q)
        );
      })
    : snapshots;

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageSnaps = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return (
    <section className="admin-page">
      <header className="admin-page-header">
        <h1 className="admin-page-title">Risk Score Snapshots</h1>
        <p className="admin-page-subtitle">
          Stored risk scores captured at specific points in time.
        </p>
      </header>

      <div className="admin-section">
        <div className="admin-section-header">
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div>
              <h2 className="admin-section-title">All snapshots</h2>
              <p className="admin-section-subtitle">
                {filtered.length !== snapshots.length
                  ? `${filtered.length} of ${snapshots.length} match.`
                  : `Showing ${snapshots.length} snapshot${snapshots.length === 1 ? "" : "s"}.`}
                {totalPages > 1 && ` Page ${safePage} of ${totalPages}.`}
              </p>
            </div>
            <button
              className="admin-btn admin-btn--sm"
              onClick={() =>
                downloadCSV(
                  `snapshots-${todayISO()}.csv`,
                  ["snapshot_id", "user_id", "score", "timestamp"],
                  filtered
                )
              }
            >
              Export CSV
            </button>
          </div>
          <input
            className="admin-search-input"
            type="search"
            placeholder="Filter by ID, user, score…"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          />
        </div>

        {snapshots.length === 0 ? (
          <p className="admin-empty-state">
            No risk score snapshots have been recorded.
          </p>
        ) : (
          <div className="admin-table-wrapper">
            <table className="admin-table admin-table--compact">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>User</th>
                  <th>Score</th>
                  <th>Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {pageSnaps.map((s) => (
                  <tr key={s.snapshot_id}>
                    <td className="admin-cell-id">{s.snapshot_id}</td>
                    <td>{s.user_id}</td>
                    <td>{s.score ?? "N/A"}</td>
                    <td>{formatTimestamp(s.timestamp)}</td>
                  </tr>
                ))}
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
    </section>
  );
}
