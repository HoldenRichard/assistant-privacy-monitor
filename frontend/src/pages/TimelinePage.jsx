import usePageTitle from "../hooks/usePageTitle.js";
import logger from "../utils/logger.js";
// src/pages/TimelinePage.jsx
// B2 — Unified privacy timeline feed (logs + flags merged by time)

import { useEffect, useState } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { Flag, ScrollText, Filter, Wifi, Trash2, X, ExternalLink } from "lucide-react";
import { useCurrentUser } from "../hooks/useCurrentUser";
import { apiGet } from "../api/client";
import Loading from "../components/Loading";
import toast from "react-hot-toast";
import "./TimelinePage.css";

function formatTs(ts) {
  if (!ts) return "—";
  const s = typeof ts === "string" ? ts : String(ts);
  const d = new Date(s.includes("T") ? s : s.replace(" ", "T") + "Z");
  if (isNaN(d.getTime())) return s.slice(0, 16).replace("T", " ");
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const SEVERITY_LABEL = { 1: "low", 2: "medium", 3: "high" };

export default function TimelinePage() {
  usePageTitle("Privacy Timeline");
  const { user, loading: sessionLoading } = useCurrentUser();
  const [searchParams, setSearchParams] = useSearchParams();
  const domainFilter = searchParams.get("domain") || null;

  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState(searchParams.get("type") || "all"); // all | log | flag | web
  const [search, setSearch] = useState(searchParams.get("q") || domainFilter || "");
  const [selected, setSelected] = useState(new Set());
  const [deleting, setDeleting] = useState(false);
  const [domainDrawer, setDomainDrawer] = useState(null); // { domain, data, loading }
  const navigate = useNavigate();

  // Sync filter + search to URL params
  useEffect(() => {
    const params = {};
    if (filter !== "all") params.type = filter;
    if (search.trim()) params.q = search.trim();
    if (domainFilter) params.domain = domainFilter;
    setSearchParams(params, { replace: true });
  }, [filter, search]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (sessionLoading || !user) return;

    Promise.allSettled([
      apiGet(`/api/logs/user/${user.user_id}`),
      apiGet(`/api/flags/user/${user.user_id}`),
    ])
      .then(([logsResult, flagsResult]) => {
        const logs = logsResult.status === "fulfilled" ? (logsResult.value || []) : [];
        const flags = flagsResult.status === "fulfilled" ? (flagsResult.value || []) : [];

        if (logsResult.status === "rejected" && flagsResult.status === "rejected") {
          setError("Could not load timeline. Check your connection and try again.");
          setItems([]);
          return;
        }
        if (logsResult.status === "rejected") logger.error("Logs fetch failed:", logsResult.reason);
        if (flagsResult.status === "rejected") logger.error("Flags fetch failed:", flagsResult.reason);

        const logItems = logs.map((l) => ({
          id: `log-${l.log_id}`,
          kind: "log",
          isWeb: l.event_type === "page_visit",
          title: l.event_type || "Event",
          body: l.event_details || l.details || "",
          ts: l.timestamp,
        }));

        const flagItems = flags.map((f) => ({
          id: `flag-${f.flag_id}`,
          kind: "flag",
          title: f.flag_type || f.type || "Privacy Flag",
          body: f.description || "",
          severity: SEVERITY_LABEL[f.severity] || "medium",
          ts: f.timestamp,
        }));

        const merged = [...logItems, ...flagItems].sort((a, b) => {
          const ta = a.ts ? new Date(a.ts.includes("T") ? a.ts : a.ts.replace(" ", "T") + "Z").getTime() : 0;
          const tb = b.ts ? new Date(b.ts.includes("T") ? b.ts : b.ts.replace(" ", "T") + "Z").getTime() : 0;
          return tb - ta;
        });

        setItems(merged);
      });
  }, [user, sessionLoading]);

  if (sessionLoading || items === null) return <Loading />;

  function toggleSelect(id) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (selected.size === visible.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(visible.map((i) => i.id)));
    }
  }

  async function handleBulkDelete() {
    if (selected.size === 0) return;
    setDeleting(true);
    try {
      const logIds = [...selected].filter((id) => id.startsWith("log-")).map((id) => Number(id.replace("log-", "")));
      const flagIds = [...selected].filter((id) => id.startsWith("flag-")).map((id) => Number(id.replace("flag-", "")));

      if (logIds.length > 0) {
        await fetch("/api/logs/bulk-delete", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ log_ids: logIds }),
        });
      }
      if (flagIds.length > 0) {
        await fetch("/api/flags/bulk-delete", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ flag_ids: flagIds }),
        });
      }
      setItems((prev) => prev.filter((i) => !selected.has(i.id)));
      setSelected(new Set());
      toast.success(`Deleted ${logIds.length + flagIds.length} item${logIds.length + flagIds.length !== 1 ? "s" : ""}`);
    } catch {
      toast.error("Failed to delete selected items");
    } finally {
      setDeleting(false);
    }
  }

  async function openDomainDrawer(domain) {
    if (!domain) return;
    setDomainDrawer({ domain, data: null, loading: true });
    try {
      const res = await fetch(`/api/extension/domain-stats/${encodeURIComponent(domain)}`, {
        credentials: "include",
      });
      const data = res.ok ? await res.json() : null;
      setDomainDrawer({ domain, data, loading: false });
    } catch {
      setDomainDrawer({ domain, data: null, loading: false });
    }
  }

  const visible = items.filter((i) => {
    if (filter === "log") return i.kind === "log" && !i.isWeb;
    if (filter === "flag") return i.kind === "flag";
    if (filter === "web") return i.isWeb;
    return true;
  }).filter((i) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      (i.title || "").toLowerCase().includes(q) ||
      (i.body || "").toLowerCase().includes(q)
    );
  });

  return (
    <>
    {/* Domain drawer */}
    {domainDrawer && (
      <div className="domain-drawer-overlay" onClick={() => setDomainDrawer(null)}>
        <div className="domain-drawer" onClick={(e) => e.stopPropagation()}>
          <div className="domain-drawer-header">
            <span className="domain-drawer-title">{domainDrawer.domain}</span>
            <div style={{ display: "flex", gap: 8 }}>
              <button
                className="domain-drawer-full-btn"
                onClick={() => navigate(`/domain/${encodeURIComponent(domainDrawer.domain)}`)}
                title="Full domain profile"
              >
                <ExternalLink size={13} /> Full profile
              </button>
              <button className="domain-drawer-close" onClick={() => setDomainDrawer(null)} aria-label="Close domain drawer">
                <X size={16} />
              </button>
            </div>
          </div>
          {domainDrawer.loading && <p className="domain-drawer-loading">Loading…</p>}
          {!domainDrawer.loading && !domainDrawer.data && (
            <p className="domain-drawer-empty">No extension data for this domain yet.</p>
          )}
          {!domainDrawer.loading && domainDrawer.data && (() => {
            const d = domainDrawer.data;
            return (
              <div className="domain-drawer-body">
                <div className="domain-drawer-stats">
                  <div className="dd-stat"><span className="dd-stat-num">{d.visits ?? 0}</span><span className="dd-stat-lbl">Visits</span></div>
                  <div className="dd-stat"><span className="dd-stat-num">{d.flags ?? 0}</span><span className="dd-stat-lbl">Flags</span></div>
                  <div className="dd-stat"><span className="dd-stat-num" style={{ color: d.risk_level === "high" ? "#ff5c7a" : d.risk_level === "medium" ? "#ffa24c" : "#22c55e" }}>{d.risk_level || "low"}</span><span className="dd-stat-lbl">Risk</span></div>
                  <div className="dd-stat"><span className="dd-stat-num">{d.unique_trackers ?? 0}</span><span className="dd-stat-lbl">Trackers</span></div>
                </div>
                {d.trackers?.length > 0 && (
                  <div className="dd-trackers">
                    {d.trackers.slice(0, 6).map((t, i) => (
                      <span key={i} className={`dd-tracker-chip dd-cat-${t.category}`}>{t.name || t.domain}</span>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>
    )}

    <div className="timeline-page user-page">
      <header className="user-page-header">
        <h1 className="user-page-title">Privacy Timeline</h1>
        <p className="user-page-subtitle">
          Every event and flag in one chronological feed.
        </p>
      </header>

      {error && (
        <div className="user-page-error" style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
          <span>{error}</span>
          <button
            style={{ fontSize: "0.8rem", padding: "4px 12px", borderRadius: "6px", border: "1px solid rgba(255,255,255,0.2)", background: "transparent", color: "inherit", cursor: "pointer" }}
            onClick={() => { setError(null); setItems(null); }}
          >
            Retry
          </button>
        </div>
      )}

      <div className="timeline-toolbar">
        <Filter size={14} className="timeline-filter-icon" />
        {[
          { key: "all",  label: "All" },
          { key: "log",  label: "Events" },
          { key: "web",  label: "Web" },
          { key: "flag", label: "Flags" },
        ].map(({ key, label }) => (
          <button
            key={key}
            className={`timeline-filter-btn ${filter === key ? "active" : ""}`}
            onClick={() => setFilter(key)}
            aria-pressed={filter === key}
          >
            {label}
          </button>
        ))}
        <span className="timeline-count">{visible.length} items</span>
        {selected.size > 0 && (
          <button
            className="timeline-bulk-delete-btn"
            onClick={handleBulkDelete}
            disabled={deleting}
            aria-label={`Delete ${selected.size} selected item${selected.size !== 1 ? "s" : ""}`}
          >
            <Trash2 size={13} />
            {deleting ? "Deleting…" : `Delete ${selected.size}`}
          </button>
        )}
      </div>

      <div className="timeline-search-row">
        <input
          className="timeline-search-input"
          type="text"
          placeholder={domainFilter ? `Filtered: ${domainFilter}` : "Search domain, event type…"}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {search && (
          <button className="timeline-search-clear" onClick={() => setSearch("")} aria-label="Clear search">✕</button>
        )}
      </div>

      {visible.length === 0 ? (
        <div className="user-empty-state">
          <svg className="user-empty-icon" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M12 36V20M20 36V14M28 36V24M36 36V10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
          </svg>
          <p className="user-empty-title">Nothing to show</p>
          <p className="user-empty-body">Use your apps or change settings and events will appear here.</p>
        </div>
      ) : (
        <>
          <div className="timeline-select-all-row">
            <label className="timeline-select-all-label">
              <input
                type="checkbox"
                checked={selected.size === visible.length && visible.length > 0}
                onChange={toggleSelectAll}
              />
              <span>{selected.size === visible.length && visible.length > 0 ? "Deselect all" : "Select all"}</span>
            </label>
          </div>
          <div className="timeline-feed">
            {visible.map((item) => (
              <div
                key={item.id}
                className={`timeline-item timeline-item--${item.kind} ${selected.has(item.id) ? "timeline-item--selected" : ""}`}
              >
                <label className="timeline-checkbox" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={selected.has(item.id)}
                    onChange={() => toggleSelect(item.id)}
                  />
                </label>
                <div className="timeline-icon">
                  {item.kind === "flag" ? <Flag size={14} /> : item.isWeb ? <Wifi size={14} /> : <ScrollText size={14} />}
                </div>
                <div
                  className={`timeline-body ${item.isWeb ? "timeline-body--clickable" : ""}`}
                  onClick={item.isWeb ? (e) => { e.stopPropagation(); const domain = item.body?.match(/Domain: ([^\s|]+)/)?.[1] || item.title; openDomainDrawer(domain); } : undefined}
                  title={item.isWeb ? "Click to view domain profile" : undefined}
                >
                  <div className="timeline-header-row">
                    <span className="timeline-title">{item.title}</span>
                    {item.kind === "flag" && (
                      <span className={`timeline-severity sev-${item.severity}`}>
                        {item.severity}
                      </span>
                    )}
                    <span className="timeline-ts">{formatTs(item.ts)}</span>
                  </div>
                  {item.body && <p className="timeline-body-text">{item.body}</p>}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
    </>
  );
}
