// src/components/CatalogBrowserModal.jsx
// Browse the full APP_METADATA catalog and quick-add apps to your dashboard.

import { useEffect, useRef, useState } from "react";
import { X, Search, Plus, Check } from "lucide-react";
import toast from "react-hot-toast";
import "./CatalogBrowserModal.css";

const RISK_LABEL = { low: "Low", medium: "Medium", high: "High" };
const RISK_CLASS = { low: "cb-risk-low", medium: "cb-risk-med", high: "cb-risk-high" };

export default function CatalogBrowserModal({ isOpen, onClose, onAdded, userApps = [] }) {
  const [apps, setApps] = useState([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(null); // metadata_id being added
  const searchTimer = useRef(null);
  const inputRef = useRef(null);

  const userAppIds = new Set((userApps || []).map((a) => a.metadata_id));

  useEffect(() => {
    if (!isOpen) return;
    fetchApps("");
    setTimeout(() => inputRef.current?.focus(), 80);
  }, [isOpen]);

  useEffect(() => {
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => fetchApps(search), 300);
    return () => clearTimeout(searchTimer.current);
  }, [search]);

  async function fetchApps(q) {
    setLoading(true);
    try {
      const url = q.trim() ? `/api/catalog?q=${encodeURIComponent(q)}` : "/api/catalog";
      const res = await fetch(url, { credentials: "include" });
      const data = res.ok ? await res.json() : [];
      setApps(Array.isArray(data) ? data : []);
    } catch {
      setApps([]);
    } finally {
      setLoading(false);
    }
  }

  async function handleAdd(app) {
    if (adding === app.metadata_id) return;
    setAdding(app.metadata_id);
    try {
      const res = await fetch("/api/user-apps/add-from-catalog", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ metadata_id: app.metadata_id }),
      });
      if (res.ok) {
        toast.success(`"${app.display_name}" added to My Apps`);
        onAdded?.();
      } else {
        const j = await res.json().catch(() => ({}));
        toast.error(j.error || "Could not add app");
      }
    } catch {
      toast.error("Network error");
    } finally {
      setAdding(null);
    }
  }

  function handleKeyDown(e) {
    if (e.key === "Escape") onClose();
  }

  if (!isOpen) return null;

  return (
    <div className="cb-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()} onKeyDown={handleKeyDown}>
      <div className="cb-panel" role="dialog" aria-modal="true" aria-label="App Catalog">
        <div className="cb-header">
          <h2 className="cb-title">Browse App Catalog</h2>
          <button className="cb-close" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="cb-search-row">
          <Search size={15} className="cb-search-icon" />
          <input
            ref={inputRef}
            className="cb-search-input"
            type="text"
            placeholder="Search apps…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button className="cb-search-clear" onClick={() => setSearch("")}>✕</button>
          )}
        </div>

        <div className="cb-list">
          {loading && <p className="cb-loading">Loading catalog…</p>}
          {!loading && apps.length === 0 && (
            <p className="cb-empty">No apps found{search ? ` for "${search}"` : ""}.</p>
          )}
          {!loading && apps.map((app) => {
            const alreadyAdded = userAppIds.has(app.metadata_id);
            const isAdding = adding === app.metadata_id;
            return (
              <div key={app.metadata_id} className="cb-row">
                <div className="cb-row-info">
                  <span className="cb-row-name">{app.display_name}</span>
                  {app.category && <span className="cb-row-cat">{app.category}</span>}
                </div>
                {app.last_risk_level && (
                  <span className={`cb-risk-pill ${RISK_CLASS[app.last_risk_level] || ""}`}>
                    {app.last_risk_score ?? "—"} {RISK_LABEL[app.last_risk_level] || app.last_risk_level}
                  </span>
                )}
                <button
                  className={`cb-add-btn ${alreadyAdded ? "cb-add-btn--added" : ""}`}
                  onClick={() => !alreadyAdded && handleAdd(app)}
                  disabled={alreadyAdded || isAdding}
                  title={alreadyAdded ? "Already in My Apps" : "Add to My Apps"}
                >
                  {alreadyAdded ? <Check size={14} /> : isAdding ? "…" : <Plus size={14} />}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
