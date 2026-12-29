import usePageTitle from "../hooks/usePageTitle.js";
// src/pages/TrackersPage.jsx
// Tracker knowledge base — all known trackers enriched with "times seen" count

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Search, Shield } from "lucide-react";
import { apiGet } from "../api/client";
import Loading from "../components/Loading";
import "./TrackersPage.css";

const CATEGORIES = ["all", "analytics", "advertising", "fingerprinting", "session_replay", "social"];

const CAT_COLORS = {
  fingerprinting: "#c084fc",
  session_replay: "#ffa24c",
  advertising:    "#ff5c7a",
  social:         "#34d399",
  analytics:      "#60a5fa",
};

const RISK_LABELS = { low: [0, 10], medium: [11, 18], high: [19, 100] };
function riskLevel(r) {
  if (r >= 19) return "high";
  if (r >= 11) return "medium";
  return "low";
}

export default function TrackersPage() {
  usePageTitle("Tracker Library");
  const [searchParams] = useSearchParams();
  const [trackers, setTrackers] = useState(null);
  const [search, setSearch] = useState(searchParams.get("search") || "");
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const [catFilter, setCatFilter] = useState("all");
  const [sort, setSort] = useState("seen"); // seen | risk | name
  const [error, setError] = useState(null);
  const debounceTimer = useRef(null);

  useEffect(() => {
    clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(debounceTimer.current);
  }, [search]);

  useEffect(() => {
    apiGet("/api/extension/tracker-library")
      .then(setTrackers)
      .catch(() => setError("Could not load tracker library."));
  }, []);

  if (!trackers) return error ? (
    <div className="trackers-page user-page"><p className="user-page-error">{error}</p></div>
  ) : <Loading />;

  const visible = trackers
    .filter((t) => catFilter === "all" || t.category === catFilter)
    .filter((t) => {
      if (!debouncedSearch.trim()) return true;
      const q = debouncedSearch.toLowerCase();
      return (t.name || "").toLowerCase().includes(q) || (t.domain || "").toLowerCase().includes(q);
    })
    .sort((a, b) => {
      if (sort === "seen") return (b.times_seen || 0) - (a.times_seen || 0);
      if (sort === "risk") return (b.risk || 0) - (a.risk || 0);
      return (a.name || "").localeCompare(b.name || "");
    });

  const totalSeen = trackers.filter((t) => t.times_seen > 0).length;
  const totalTrackers = trackers.length;

  return (
    <div className="trackers-page user-page">
      <header className="user-page-header">
        <h1 className="user-page-title">Tracker Library</h1>
        <p className="user-page-subtitle">
          {totalSeen} of {totalTrackers} known trackers detected in your browsing history.
        </p>
      </header>

      {/* Toolbar */}
      <div className="trackers-toolbar">
        <div className="trackers-search-wrap">
          <Search size={14} className="trackers-search-icon" />
          <input
            className="trackers-search"
            type="text"
            placeholder="Search trackers…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="trackers-filters">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              className={`trackers-cat-btn ${catFilter === c ? "active" : ""}`}
              onClick={() => setCatFilter(c)}
              style={c !== "all" && catFilter === c ? { borderColor: CAT_COLORS[c], color: CAT_COLORS[c] } : {}}
            >
              {c === "all" ? "All" : c.replace("_", " ")}
            </button>
          ))}
        </div>

        <div className="trackers-sort">
          <span className="trackers-sort-label">Sort:</span>
          {[["seen", "Times seen"], ["risk", "Risk score"], ["name", "Name"]].map(([key, label]) => (
            <button
              key={key}
              className={`trackers-sort-btn ${sort === key ? "active" : ""}`}
              onClick={() => setSort(key)}
            >
              {label}
            </button>
          ))}
        </div>

        <span className="trackers-count">{visible.length} trackers</span>
      </div>

      {/* Grid */}
      {visible.length === 0 ? (
        <div className="user-empty-state">
          <Shield size={36} className="user-empty-icon" style={{ color: "var(--text-muted)" }} />
          <p className="user-empty-title">No trackers found</p>
          <p className="user-empty-body">Try adjusting your search or category filter.</p>
        </div>
      ) : (
        <div className="trackers-grid">
          {visible.map((t) => {
            const level = riskLevel(t.risk || 0);
            const catColor = CAT_COLORS[t.category] || "#64748b";
            return (
              <div key={t.domain} className={`tracker-card ${t.times_seen > 0 ? "tracker-card--seen" : ""} ${t.is_custom ? "tracker-card--custom" : ""}`}>
                <div className="tracker-card-top">
                  <span className="tracker-card-name">{t.name}</span>
                  <span className={`tracker-risk-badge risk-${level}`}>{level}</span>
                </div>
                <span className="tracker-card-domain">{t.domain}</span>
                {t.description && (
                  <p className="tracker-card-desc">{t.description}</p>
                )}
                <div className="tracker-card-meta">
                  <span className="tracker-cat-chip" style={{ borderColor: catColor, color: catColor }}>
                    {(t.category || "other").replace("_", " ")}
                  </span>
                  {t.is_custom && (
                    <span className="tracker-custom-chip">custom</span>
                  )}
                  {t.times_seen > 0 && (
                    <span className="tracker-seen-chip">
                      Seen {t.times_seen}×
                    </span>
                  )}
                  {t.privacy_policy_url && (
                    <a
                      className="tracker-policy-link"
                      href={t.privacy_policy_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                    >
                      Policy ↗
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
