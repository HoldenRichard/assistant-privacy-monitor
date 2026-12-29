import usePageTitle from "../hooks/usePageTitle.js";
// src/pages/FlagsPage.jsx
import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { apiGet, apiDelete } from "../api/client";
import ConfirmModal from "../components/ConfirmModal";
import Loading from "../components/Loading";
import { downloadCSV, todayISO } from "../utils/downloadCSV";
import "../admin/admin-base.css";
import "../admin/admin-page.css";
import "../admin/admin-card.css";

function classifySeverity(severity) {
  if (severity == null) return "unknown";
  const n = Number(severity);
  if (Number.isNaN(n)) return "unknown";
  if (n <= 3) return "low";
  if (n <= 7) return "medium";
  return "high";
}

function severityLabel(severity) {
  const s = classifySeverity(severity);
  if (s === "low") return "Low";
  if (s === "medium") return "Medium";
  if (s === "high") return "High";
  return "Unknown";
}

const PAGE_SIZE = 24;

export default function FlagsPage() {
  usePageTitle("Admin — Flags");
  const [flags, setFlags] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);

  async function load() {
    const res = await apiGet("/api/flags");
    setFlags(res || []);
  }

  useEffect(() => {
    load();
  }, []);

  const handleDelete = (flagId) => setConfirmId(flagId);

  async function handleConfirmedDelete() {
    const flagId = confirmId;
    setConfirmId(null);
    setDeletingId(flagId);
    try {
      const res = await apiDelete(`/api/flags/${flagId}`);
      if (res && res.error) {
        toast.error(res.error);
      } else {
        toast.success("Flag deleted.");
        setSelected((prev) => { const s = new Set(prev); s.delete(flagId); return s; });
      }
      await load();
    } catch {
      toast.error("Could not delete flag.");
    } finally {
      setDeletingId(null);
    }
  }

  async function handleBulkDelete() {
    setConfirmBulk(false);
    setBulkDeleting(true);
    try {
      const res = await fetch("/api/flags/bulk-delete", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [...selected] }),
      });
      const json = await res.json();
      if (!res.ok) { toast.error(json.error || "Bulk delete failed."); return; }
      toast.success(`Deleted ${json.deleted} flag${json.deleted === 1 ? "" : "s"}.`);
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

  if (flags === null) return <Loading />;

  const filtered = search.trim()
    ? flags.filter((f) => {
        const q = search.toLowerCase();
        return (
          String(f.flag_id).includes(q) ||
          (f.type || "").toLowerCase().includes(q) ||
          (f.description || "").toLowerCase().includes(q) ||
          severityLabel(f.severity).toLowerCase().includes(q)
        );
      })
    : flags;

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageFlags = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const pageIds = pageFlags.map((f) => f.flag_id);
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const somePageSelected = pageIds.some((id) => selected.has(id));

  function togglePageAll() {
    const allSel = pageIds.every((id) => selected.has(id));
    setSelected((prev) => {
      const s = new Set(prev);
      pageIds.forEach((id) => (allSel ? s.delete(id) : s.add(id)));
      return s;
    });
  }

  return (
    <section className="admin-page">
      <ConfirmModal
        isOpen={confirmId !== null}
        title="Delete flag?"
        message="This privacy flag will be permanently removed."
        confirmLabel="Delete"
        onConfirm={handleConfirmedDelete}
        onCancel={() => setConfirmId(null)}
        danger
      />
      <ConfirmModal
        isOpen={confirmBulk}
        title={`Delete ${selected.size} flag${selected.size === 1 ? "" : "s"}?`}
        message="All selected privacy flags will be permanently removed."
        confirmLabel={`Delete ${selected.size}`}
        onConfirm={handleBulkDelete}
        onCancel={() => setConfirmBulk(false)}
        danger
      />
      <header className="admin-page-header">
        <h1 className="admin-page-title">Privacy Flags</h1>
        <p className="admin-page-subtitle">
          Signals that something risky or unusual happened during an interaction.
        </p>
      </header>

      {flags.length > 0 && (
        <div className="admin-section-header" style={{ marginBottom: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <p className="admin-section-subtitle" style={{ margin: 0 }}>
              {filtered.length !== flags.length
                ? `${filtered.length} of ${flags.length} flags match.`
                : `${flags.length} flag${flags.length === 1 ? "" : "s"} total.`}
            </p>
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
                    `flags-${todayISO()}.csv`,
                    ["flag_id", "log_id", "type", "description", "severity", "app_id"],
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
            placeholder="Search by type, description, severity…"
            value={search}
            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          />
        </div>
      )}

      {/* Select-all row for current page */}
      {pageFlags.length > 0 && (
        <div style={{ marginBottom: 10, display: "flex", alignItems: "center", gap: 10 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: "0.8rem", color: "var(--text-muted)", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={allPageSelected}
              ref={(el) => { if (el) el.indeterminate = somePageSelected && !allPageSelected; }}
              onChange={togglePageAll}
            />
            Select page
          </label>
          {selected.size > 0 && (
            <span style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
              {selected.size} selected
            </span>
          )}
        </div>
      )}

      {flags.length === 0 ? (
        <p className="admin-empty-state">No flags have been raised.</p>
      ) : filtered.length === 0 ? (
        <p className="admin-empty-state">No flags match your search.</p>
      ) : (
        <>
          <div className="admin-card-grid">
            {pageFlags.map((flag) => {
              const sev = classifySeverity(flag.severity);
              const isSelected = selected.has(flag.flag_id);
              return (
                <article
                  key={flag.flag_id}
                  className={`admin-card admin-card--secondary${isSelected ? " admin-row--selected" : ""}`}
                  style={isSelected ? { outline: "2px solid var(--accent, #ff6600)", outlineOffset: "2px" } : {}}
                >
                  <div className="admin-card-header">
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelect(flag.flag_id)}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={`Select flag ${flag.flag_id}`}
                      />
                      <div>
                        <h2 className="admin-card-title">Flag #{flag.flag_id}</h2>
                        <p className="admin-card-subtitle">
                          Attached to log #{flag.log_id}
                        </p>
                      </div>
                    </div>
                    <span className={`admin-tag admin-tag--${sev}`}>
                      {severityLabel(flag.severity)}
                    </span>
                  </div>

                  <p className="admin-card-text">
                    {flag.description || "No description provided."}
                  </p>

                  <div className="admin-card-footer admin-card-footer--actions">
                    <button
                      className="admin-btn admin-btn--danger admin-btn--sm"
                      onClick={() => handleDelete(flag.flag_id)}
                      disabled={deletingId === flag.flag_id}
                    >
                      {deletingId === flag.flag_id ? "Deleting…" : "Delete flag"}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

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
        </>
      )}
    </section>
  );
}
