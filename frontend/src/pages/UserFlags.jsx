import usePageTitle from "../hooks/usePageTitle.js";
import logger from "../utils/logger.js";
// src/pages/UserFlags.jsx

import { useEffect, useState } from "react";
import { apiGet } from "../api/client";
import Loading from "../components/Loading";
import "./UserCollections.css";

/* -------------------------------------------------------
   Helper utilities
------------------------------------------------------- */

// DB stores severity as 1=low, 2=medium, 3=high, 4=critical
const SEVERITY_LABEL = { 1: "Low", 2: "Medium", 3: "High", 4: "Critical" };
const SEVERITY_COLOR = {
  1: "#3eca7a",
  2: "#ffa24c",
  3: "#ff5c7a",
  4: "#d7263d",
};

function severityLabel(sev) {
  if (sev == null) return "N/A";
  const n = Number(sev);
  return SEVERITY_LABEL[n] ?? String(sev);
}

function severityColor(sev) {
  if (sev == null) return "var(--text-muted)";
  const n = Number(sev);
  if (SEVERITY_COLOR[n]) return SEVERITY_COLOR[n];
  // fallback: string-based
  const s = String(sev).toLowerCase();
  if (s.includes("critical")) return "#d7263d";
  if (s.includes("high")) return "#ff5c7a";
  if (s.includes("med")) return "#ffa24c";
  if (s.includes("low")) return "#3eca7a";
  return "var(--text-muted)";
}

function formatTimestamp(ts) {
  if (!ts) return "No timestamp";
  if (typeof ts === "string") {
    if (ts.includes(" ")) return ts;
    return ts.replace("T", " ").split(".")[0];
  }
  return String(ts);
}

/* -------------------------------------------------------
   Component
------------------------------------------------------- */

export default function UserFlags() {
  usePageTitle("Privacy Flags");
  const [flags, setFlags] = useState(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState(null);

  function load() {
    apiGet("/api/session")
      .then((session) => session?.authenticated ? apiGet(`/api/flags/user/${session.user.user_id}`) : [])
      .then((res) => {
        setFlags(res || []);
        setError(null);
      })
      .catch((err) => {
        logger.error("Failed to load flags:", err);
        setError("Could not load your privacy flags. Try refreshing.");
        setFlags([]);
      });
  }

  useEffect(() => { load(); }, []);

  if (flags === null) return <Loading />;

  return (
    <div className="user-page">
      <header className="user-page-header">
        <h1 className="user-page-title">Your Privacy Flags</h1>
        <p className="user-page-subtitle">
          These flags represent events or behaviors that may pose privacy risks.
        </p>
      </header>

      {error && (
        <div className="user-page-error" style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
          <span>{error}</span>
          <button
            style={{ fontSize: "0.8rem", padding: "4px 12px", borderRadius: "6px", border: "1px solid rgba(255,255,255,0.2)", background: "transparent", color: "inherit", cursor: "pointer" }}
            onClick={load}
          >Retry</button>
        </div>
      )}

      {!error && flags.length > 0 && (
        <div className="user-page-toolbar">
          <input
            className="user-search-input"
            type="search"
            placeholder="Search flags…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      )}

      {!error && flags.length === 0 ? (
        <div className="user-empty-state">
          <svg className="user-empty-icon" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M12 8v32M12 8l20 10-20 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
            <circle cx="36" cy="36" r="6" stroke="currentColor" strokeWidth="2"/>
            <path d="M33.8 36l1.5 1.5 3-3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
          <p className="user-empty-title">No flags raised</p>
          <p className="user-empty-body">AssIstant hasn't detected any risky behavior yet. Keep it up.</p>
        </div>
      ) : (
        <div className="user-grid">
          {flags.filter((flag) => {
            if (!search.trim()) return true;
            const q = search.toLowerCase();
            return (
              (flag.type || "").toLowerCase().includes(q) ||
              (flag.description || "").toLowerCase().includes(q) ||
              severityLabel(flag.severity).toLowerCase().includes(q)
            );
          }).map((flag) => (
            <article key={flag.flag_id} className="user-card flag-card">
              <div className="user-card-header">
                <div>
                  <h2 className="user-card-title">
                    {flag.type || "Privacy Flag"}
                  </h2>
                  <p className="user-card-meta">
                    {formatTimestamp(flag.timestamp)}
                  </p>
                </div>

                {/* Severity pill */}
                <span
                  className="user-pill"
                  style={{
                    backgroundColor: severityColor(flag.severity),
                    color: "#fff",
                  }}
                >
                  {severityLabel(flag.severity)}
                </span>
              </div>

              {flag.description && (
                <p className="user-card-body-muted">{flag.description}</p>
              )}

              {flag.details && (
                <p className="user-card-body-line">
                  <span className="user-card-label">Details:</span>{" "}
                  {flag.details}
                </p>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
