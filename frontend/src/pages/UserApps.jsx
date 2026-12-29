import usePageTitle from "../hooks/usePageTitle.js";
import logger from "../utils/logger.js";
// src/pages/UserApps.jsx
// Shows personalized analyzed apps (USER_APPS) with logos + risk pills.
// Updated with delete functionality + improved logo fallbacks.

import { useEffect, useState } from "react";
import { apiPost, apiDelete, apiGet } from "../api/client";
import toast from "react-hot-toast";
import AnalyzeModal from "../components/AnalyzeModal";
import CatalogBrowserModal from "../components/CatalogBrowserModal";
import AppDetailModal from "../components/AppDetailModal";
import ConfirmModal from "../components/ConfirmModal";
import Loading from "../components/Loading";
import "./UserCollections.css";

export default function UserApps() {
  usePageTitle("My Apps");
  const [apps, setApps] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [reanalyzing, setReanalyzing] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState(null); // { metadata_id, display_name }
  const [domainRisk, setDomainRisk] = useState({}); // domain → { level, visits }
  const [sortBy, setSortBy] = useState("date"); // "date" | "name" | "score"
  const [riskFilter, setRiskFilter] = useState("all"); // "all" | "low" | "medium" | "high"
  const [catFilter, setCatFilter] = useState("all"); // "all" | category string
  const [selected, setSelected] = useState(new Set()); // metadata_ids selected for bulk delete
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [isCatalogOpen, setIsCatalogOpen] = useState(false);
  const [reanalyzingId, setReanalyzingId] = useState(null);

  // -----------------------------------
  // FETCH USER_APPS
  // -----------------------------------
  const loadApps = async () => {
    try {
      setIsLoading(true);
      setLoadError(null);
      const data = await apiGet("/api/user-apps");
      setApps(data || []);
    } catch (err) {
      logger.error("Failed to load apps:", err);
      setLoadError("Could not load your apps. Check your connection and try again.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadApps();
  }, []);

  // Fetch extension domain risk for each app that has a domain
  useEffect(() => {
    if (apps.length === 0) return;
    const domains = [...new Set(
      apps.map((a) => {
        const url = a.url || a.canonical_url || null;
        if (!url) return null;
        try { return new URL(url).hostname; } catch { return null; }
      }).filter(Boolean)
    )];
    if (domains.length === 0) return;
    const riskMap = {};
    Promise.allSettled(
      domains.map((d) =>
        apiGet(`/api/extension/domain-stats/${encodeURIComponent(d)}`)
          .then((data) => {
            if (data && data.visits > 0) riskMap[d] = { level: data.risk_level, visits: data.visits };
          })
          .catch(() => {})
      )
    ).then(() => setDomainRisk({ ...riskMap }));
  }, [apps]);

  // -----------------------------------
  // DOMAIN / LOGO HELPERS
  // -----------------------------------

  const inferDomainFromName = (name = "") => {
    const lower = name.toLowerCase().trim();
    if (!lower) return null;
    if (lower.includes("tiktok") || lower.includes("tik tok")) return "tiktok.com";
    if (lower.includes("instagram") || lower.includes("insta")) return "instagram.com";
    if (lower.includes("facebook")) return "facebook.com";
    if (lower.includes("snapchat") || lower === "snap") return "snapchat.com";
    if (lower.includes("twitter") || lower === "x") return "twitter.com";
    if (lower.includes("youtube")) return "youtube.com";
    if (lower.includes("google")) return "google.com";
    return null;
  };

  const getBestUrl = (app) => {
    if (app.url) return app.url;
    if (app.canonical_url) return app.canonical_url;

    const inferred = inferDomainFromName(app.display_name || app.slug);
    return inferred ? `https://${inferred}` : null;
  };

  const getLogoUrl = (app) => {
    const url = getBestUrl(app);
    if (!url) return null;

    try {
      const host = new URL(url).hostname;
      if (host.includes("bing.com")) return null; // Avoid bad sources
      return `https://logo.clearbit.com/${host}`;
    } catch {
      return null;
    }
  };

  // -----------------------------------
  // RISK COLOR CODING
  // -----------------------------------
  const riskColor = (level) => {
    switch ((level || "").toLowerCase()) {
      case "low":
        return "risk-low";
      case "medium":
        return "risk-medium";
      case "high":
        return "risk-high";
      default:
        return "risk-unknown";
    }
  };

  // -----------------------------------
  // BULK RE-ANALYZE
  // -----------------------------------
  const handleBulkReanalyze = async () => {
    if (apps.length === 0) return;
    setReanalyzing(true);

    let success = 0;
    let failed = 0;

    for (const app of apps) {
      try {
        await apiPost("/api/analyze-app", {
          app_name: app.display_name,
          url: app.url || app.canonical_url || null,
          category: app.category || null,
        });
        success++;
      } catch {
        failed++;
      }
    }

    setReanalyzing(false);

    const msg = failed === 0
      ? `Re-analyzed ${success} app${success === 1 ? "" : "s"} successfully.`
      : `Bulk reanalysis: ${success} updated, ${failed} failed.`;

    if (failed === 0) {
      toast.success(msg);
    } else {
      toast.error(msg);
    }

    // Persist as a notification
    apiPost("/api/notifications/create", { type: "bulk_reanalysis", message: msg }).catch(() => {});

    await loadApps();
  };

  // -----------------------------------
  // SINGLE-APP REANALYZE
  // -----------------------------------
  const handleReanalyzeOne = async (app, e) => {
    e.stopPropagation();
    setReanalyzingId(app.metadata_id);
    try {
      await apiPost("/api/analyze-app", {
        app_name: app.display_name,
        url: app.url || app.canonical_url || null,
        category: app.category || null,
      });
      toast.success(`"${app.display_name}" re-analyzed`);
      await loadApps();
    } catch (err) {
      toast.error(err?.message?.split("—")[1]?.trim() || "Re-analysis failed");
    } finally {
      setReanalyzingId(null);
    }
  };

  // -----------------------------------
  // DELETE HANDLER
  // -----------------------------------
  const handleDelete = (metadata_id, display_name) => {
    setConfirmTarget({ metadata_id, display_name });
  };

  const handleConfirmedDelete = async () => {
    const { metadata_id, display_name } = confirmTarget;
    setConfirmTarget(null);

    try {
      await apiDelete(`/api/user-apps/${metadata_id}`);
      toast.success(`"${display_name}" removed.`);
      loadApps();
    } catch (err) {
      logger.error("Error deleting app:", err);
      toast.error("Something went wrong removing that app.");
    }
  };

  // -----------------------------------
  // BULK DELETE
  // -----------------------------------
  const toggleSelect = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const handleBulkDelete = async () => {
    if (selected.size === 0) return;
    setBulkDeleting(true);
    try {
      await apiDelete("/api/user-apps/bulk-delete", { ids: [...selected] });
      toast.success(`Removed ${selected.size} app${selected.size > 1 ? "s" : ""}`);
      setSelected(new Set());
      await loadApps();
    } catch {
      toast.error("Bulk delete failed");
    } finally {
      setBulkDeleting(false);
    }
  };

  // -----------------------------------
  // SORT + FILTER
  // -----------------------------------
  const categories = [...new Set(apps.map((a) => (a.category || "Uncategorized").toLowerCase()))].sort();

  const displayedApps = apps
    .filter((a) => riskFilter === "all" || (a.last_risk_level || "").toLowerCase() === riskFilter)
    .filter((a) => catFilter === "all" || (a.category || "Uncategorized").toLowerCase() === catFilter)
    .sort((a, b) => {
      if (sortBy === "name") return (a.display_name || "").localeCompare(b.display_name || "");
      if (sortBy === "score") return (b.last_risk_score ?? 0) - (a.last_risk_score ?? 0);
      // default: date descending
      return new Date(b.last_analyzed_at || 0) - new Date(a.last_analyzed_at || 0);
    });

  // -----------------------------------
  // RENDER
  // -----------------------------------
  return (
    <div className="user-page user-apps-page">
      <header className="user-page-header">
        <h1 className="user-page-title">My Apps</h1>
        <p className="user-page-subtitle">
          These are the apps and sites you've asked AssIstant to analyze.
        </p>
      </header>

      <div className="user-page-toolbar">
        {apps.length > 0 && (
          <button
            className="btn-secondary"
            onClick={handleBulkReanalyze}
            disabled={reanalyzing}
            title="Re-run risk analysis on all your apps"
          >
            {reanalyzing ? "Re-analyzing…" : "↻ Re-analyze all"}
          </button>
        )}
        <button
          className="btn-secondary"
          onClick={() => setIsCatalogOpen(true)}
          title="Browse all apps in the catalog"
        >
          Browse Catalog
        </button>
        <button
          className="btn-primary analyze-btn"
          onClick={() => setIsModalOpen(true)}
        >
          + Analyze New App
        </button>
      </div>

      {/* Bulk-select toolbar */}
      {selected.size > 0 && (
        <div className="user-bulk-bar">
          <span className="user-bulk-count">{selected.size} selected</span>
          <button className="user-bulk-clear" onClick={() => setSelected(new Set())}>Clear</button>
          <button className="user-bulk-delete btn-secondary" onClick={handleBulkDelete} disabled={bulkDeleting}>
            {bulkDeleting ? "Removing…" : `Remove ${selected.size}`}
          </button>
        </div>
      )}

      {/* Sort / Filter bar */}
      {apps.length > 1 && (
        <div className="user-filter-bar">
          <div className="user-filter-pills">
            {["all", "low", "medium", "high"].map((level) => (
              <button
                key={level}
                className={`user-filter-pill${riskFilter === level ? " user-filter-pill--active" : ""}${level !== "all" ? ` user-filter-pill--${level}` : ""}`}
                onClick={() => setRiskFilter(level)}
              >
                {level === "all" ? "All risk" : level.charAt(0).toUpperCase() + level.slice(1)}
              </button>
            ))}
            {categories.length > 1 && categories.map((cat) => (
              <button
                key={cat}
                className={`user-filter-pill user-filter-pill--cat${catFilter === cat ? " user-filter-pill--active" : ""}`}
                onClick={() => setCatFilter(catFilter === cat ? "all" : cat)}
              >
                {cat}
              </button>
            ))}
          </div>
          <select
            className="user-sort-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
          >
            <option value="date">Sort: Recent</option>
            <option value="score">Sort: Risk ↑</option>
            <option value="name">Sort: Name A–Z</option>
          </select>
        </div>
      )}

      {/* Catalog Browser Modal */}
      <CatalogBrowserModal
        isOpen={isCatalogOpen}
        onClose={() => setIsCatalogOpen(false)}
        onAdded={() => { loadApps(); window.dispatchEvent(new CustomEvent("risk-updated")); }}
        userApps={apps}
      />

      {/* Analyze Modal */}
      <AnalyzeModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onAnalyzed={() => {
          loadApps();
          window.dispatchEvent(new CustomEvent("risk-updated"));
        }}
        userApps={apps}
      />

      {/* Confirm Delete Modal */}
      <ConfirmModal
        isOpen={!!confirmTarget}
        title="Remove app?"
        message={`Remove "${confirmTarget?.display_name}" from your dashboard? This won't delete the app's analysis data.`}
        confirmLabel="Remove"
        onConfirm={handleConfirmedDelete}
        onCancel={() => setConfirmTarget(null)}
        danger
      />

      {/* App Detail Modal */}
      {detailId !== null && (
        <AppDetailModal
          key={detailId}
          metadataId={detailId}
          onClose={() => setDetailId(null)}
        />
      )}

      {/* Loading */}
      {isLoading && <Loading />}

      {/* Error state */}
      {!isLoading && loadError && (
        <div className="user-empty-state">
          <p className="user-empty-title" style={{ color: "#fca5a5" }}>Failed to load apps</p>
          <p className="user-empty-body">{loadError}</p>
          <button className="ua-btn ua-btn--primary" onClick={loadApps} style={{ marginTop: "1rem" }}>Retry</button>
        </div>
      )}

      {/* Empty state */}
      {!isLoading && !loadError && apps.length === 0 && (
        <div className="user-empty-state">
          <svg className="user-empty-icon" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
            <rect x="8" y="8" width="32" height="32" rx="8" stroke="currentColor" strokeWidth="2" strokeDasharray="4 3"/>
            <circle cx="24" cy="22" r="5" stroke="currentColor" strokeWidth="2"/>
            <path d="M14 36c0-5.52 4.48-10 10-10s10 4.48 10 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
          </svg>
          <p className="user-empty-title">No apps analyzed yet</p>
          <p className="user-empty-body">Click <strong>Analyze New App</strong> to run your first privacy check.</p>
        </div>
      )}

      {/* No results after filter */}
      {!isLoading && !loadError && apps.length > 0 && displayedApps.length === 0 && (
        <p className="user-filter-empty">No {riskFilter} risk apps. <button className="link-btn" onClick={() => setRiskFilter("all")}>Clear filter</button></p>
      )}

      {/* Apps Grid */}
      {!isLoading && displayedApps.length > 0 && (
        <div className="user-grid">
          {displayedApps.map((app) => {
            const logoUrl = getLogoUrl(app);
            const firstLetter = (app.display_name || "?").charAt(0).toUpperCase();

            const appDomain = (() => {
              const url = app.url || app.canonical_url || null;
              if (!url) return null;
              try { return new URL(url).hostname; } catch { return null; }
            })();
            const extRisk = appDomain ? domainRisk[appDomain] : null;

            return (
              <article
                key={app.metadata_id}
                className={`user-card app-card app-card--clickable${selected.has(app.metadata_id) ? " app-card--selected" : ""}`}
                onClick={() => setDetailId(app.metadata_id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === "Enter" && setDetailId(app.metadata_id)}
              >
                <input
                  type="checkbox"
                  className="app-card-checkbox"
                  checked={selected.has(app.metadata_id)}
                  onChange={() => {}}
                  onClick={(e) => { e.stopPropagation(); toggleSelect(app.metadata_id); }}
                  aria-label={`Select ${app.display_name}`}
                />
                {extRisk && (
                  <div className={`app-ext-badge app-ext-badge--${extRisk.level}`} title={`Seen ${extRisk.visits} time${extRisk.visits !== 1 ? "s" : ""} in browser — ${extRisk.level} risk`}>
                    ⦿ {extRisk.level}
                  </div>
                )}
                <div className="app-card-header">
                  {/* Logo — prefer uploaded icon, then Clearbit, then placeholder */}
                  {app.icon_data_url ? (
                    <img
                      src={app.icon_data_url}
                      alt={`${app.display_name} logo`}
                      className="app-logo"
                    />
                  ) : logoUrl ? (
                    <img
                      src={logoUrl}
                      alt={`${app.display_name} logo`}
                      className="app-logo"
                      onError={(e) => (e.currentTarget.style.display = "none")}
                    />
                  ) : (
                    <div
                      className={`app-logo-placeholder ${riskColor(
                        app.last_risk_level
                      )}`}
                    >
                      {firstLetter}
                    </div>
                  )}

                  {/* App Info */}
                  <div className="app-card-info">
                    <h3 className="app-name">{app.display_name}</h3>
                    <span className="app-category-tag">
                      {app.category || "Uncategorized"}
                    </span>
                  </div>

                  {/* REANALYZE + DELETE BUTTONS */}
                  <button
                    className="delete-app-btn"
                    title="Re-analyze this app"
                    aria-label={`Re-analyze ${app.display_name}`}
                    disabled={reanalyzingId === app.metadata_id}
                    onClick={(e) => handleReanalyzeOne(app, e)}
                    style={{ marginRight: 4 }}
                  >
                    {reanalyzingId === app.metadata_id ? "…" : "↻"}
                  </button>
                  <button
                    className="delete-app-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDelete(app.metadata_id, app.display_name);
                    }}
                  >
                    ✕
                  </button>
                </div>

                {/* Risk Pill */}
                <div className={`risk-pill ${riskColor(app.last_risk_level)}`}>
                  {app.last_risk_score} — {app.last_risk_level}
                </div>

                {/* Timestamp + staleness warning */}
                <p className="analyzed-at">
                  Last analyzed:{" "}
                  {app.last_analyzed_at ? (
                    <>
                      {new Date(app.last_analyzed_at).toLocaleString()}
                      {(Date.now() - new Date(app.last_analyzed_at).getTime()) > 30 * 24 * 60 * 60 * 1000 && (
                        <span
                          className="stale-warning"
                          title="Analysis is over 30 days old — consider re-analyzing"
                        >
                          {" "}⚠ Stale
                        </span>
                      )}
                    </>
                  ) : "Unknown"}
                </p>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
