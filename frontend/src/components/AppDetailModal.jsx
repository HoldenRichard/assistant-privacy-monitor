// src/components/AppDetailModal.jsx
// Full-detail drawer for a single analyzed app.

import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { X, ExternalLink, Shield, Activity, Share2, Upload, Sparkles } from "lucide-react";
import toast from "react-hot-toast";
import { apiGet, apiPost } from "../api/client";
import "./AppDetailModal.css";

const RISK_LABEL = { low: "Low", medium: "Medium", high: "High" };
const RISK_COLOR = { low: "var(--risk-low)", medium: "var(--risk-medium)", high: "var(--risk-high)" };

function ScoreBar({ score, color }) {
  return (
    <div className="adm-bar-track">
      <div
        className="adm-bar-fill"
        style={{ width: `${Math.max(2, score)}%`, background: color }}
      />
    </div>
  );
}

function DimensionIcon({ id }) {
  if (id === "sharing") return <Share2 size={14} />;
  if (id === "tracking") return <Activity size={14} />;
  return <Shield size={14} />;
}

export default function AppDetailModal({ metadataId, onClose }) {
  const navigate = useNavigate();
  const iconInputRef = useRef(null);
  const panelRef = useRef(null);

  // Keyboard: Escape closes, Tab stays within panel
  const handleKeyDown = useCallback((e) => {
    if (e.key === "Escape") { onClose(); return; }
    if (e.key !== "Tab" || !panelRef.current) return;
    const focusable = panelRef.current.querySelectorAll(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    );
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first) { e.preventDefault(); last.focus(); }
    } else {
      if (document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  }, [onClose]);

  useEffect(() => {
    document.addEventListener("keydown", handleKeyDown);
    // Focus the panel so Escape works immediately
    setTimeout(() => panelRef.current?.focus(), 0);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);
  const [detail, setDetail] = useState(null);
  const [percentile, setPercentile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [extDomain, setExtDomain] = useState(null); // domain stats from extension
  const [iconPreview, setIconPreview] = useState(null); // locally uploaded icon
  const [isAdmin, setIsAdmin] = useState(false);

  // Auto-detect admin role from session
  useEffect(() => {
    apiGet("/api/session")
      .then((d) => { if (d?.user?.is_admin) setIsAdmin(true); })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!metadataId) return;

    // Single fetch for detail — reuse result for both state + extension domain lookup
    apiGet(`/api/app-detail/${metadataId}`)
      .then((data) => {
        setDetail(data);

        // Best-effort extension domain stats from the same detail response
        const url = data.url || data.canonical_url || null;
        if (url) {
          let domain;
          try { domain = new URL(url).hostname; } catch { /* ignore */ }
          if (domain) {
            apiGet(`/api/extension/domain-stats/${encodeURIComponent(domain)}`)
              .then((ext) => { if (ext && ext.visits > 0) setExtDomain({ domain, ...ext }); })
              .catch(() => {});
          }
        }

        return apiGet(`/api/app-percentile/${metadataId}`);
      })
      .then((p) => { if (p && !p.error) setPercentile(p); })
      .catch((e) => setError(`Could not load app details. (${e.message})`))
      .finally(() => setLoading(false));
  }, [metadataId]);

  // Close on backdrop click
  function handleBackdrop(e) {
    if (e.target === e.currentTarget) onClose();
  }

  const level = detail?.last_risk_level || "unknown";
  const score = detail?.last_risk_score ?? null;
  const levelColor = RISK_COLOR[level] || "var(--text-muted)";

  return (
    <div className="adm-backdrop" onClick={handleBackdrop}>
      <div className="adm-panel" role="dialog" aria-modal="true" ref={panelRef} tabIndex={-1} style={{ outline: "none" }}>
        {/* Header */}
        <div className="adm-header">
          <div className="adm-header-left">
            {(iconPreview || detail?.icon_data_url) && (
              <img
                src={iconPreview || detail.icon_data_url}
                alt=""
                className="adm-app-icon"
              />
            )}
            <div>
              <h2 className="adm-title">
                {loading ? "Loading…" : detail?.display_name || "App Detail"}
              </h2>
              {detail?.category && (
                <span className="adm-category">{detail.category}</span>
              )}
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {!loading && detail && (
              <button
                className="adm-ask-ai-btn"
                onClick={() => navigate(`/chat?context=${encodeURIComponent(detail.display_name || "")}`)}
                title="Ask Privacy Advisor about this app"
              >
                <Sparkles size={13} />
                Ask AI
              </button>
            )}
            {isAdmin && !loading && detail && (
              <>
                <input
                  ref={iconInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                  style={{ display: "none" }}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (file.size > 200_000) { toast.error("Image too large (max 200 KB)"); return; }
                    const reader = new FileReader();
                    reader.onload = async (ev) => {
                      const dataUrl = ev.target.result;
                      setIconPreview(dataUrl);
                      try {
                        await apiPost(`/api/admin/apps/${metadataId}/icon`, { data_url: dataUrl });
                        toast.success("Icon updated");
                      } catch { toast.error("Failed to upload icon"); }
                    };
                    reader.readAsDataURL(file);
                  }}
                />
                <button
                  className="adm-icon-upload-btn"
                  onClick={() => iconInputRef.current?.click()}
                  title="Upload app icon"
                >
                  <Upload size={14} />
                </button>
              </>
            )}
            <button className="adm-close" onClick={onClose} aria-label="Close">
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="adm-body">
          {loading && (
            <div className="adm-skeleton-wrap">
              <div className="adm-skeleton adm-skeleton--score" />
              <div className="adm-skeleton adm-skeleton--bar" />
              <div className="adm-skeleton adm-skeleton--bar" style={{ width: "75%" }} />
              <div className="adm-skeleton adm-skeleton--bar" style={{ width: "60%", marginTop: "1rem" }} />
              <div className="adm-skeleton adm-skeleton--bar" />
              <div className="adm-skeleton adm-skeleton--bar" style={{ width: "80%" }} />
            </div>
          )}
          {error && <p className="adm-error">{error}</p>}

          {!loading && !error && detail && (
            <>
              {/* Risk badge + summary */}
              <div className="adm-risk-row">
                <div
                  className="adm-score-badge"
                  style={{ borderColor: levelColor, color: levelColor }}
                >
                  <span className="adm-score-num">{score ?? "—"}</span>
                  <span className="adm-score-label">
                    {RISK_LABEL[level] || level} risk
                  </span>
                </div>

                {detail.summary && (
                  <p className="adm-summary">{detail.summary}</p>
                )}
              </div>

              {/* Percentile benchmarking */}
              {percentile && percentile.percentile !== null && (
                <div className="adm-percentile-row">
                  <span className="adm-percentile-label">You vs other users</span>
                  <div className="adm-percentile-bar-track">
                    <div
                      className="adm-percentile-bar-fill"
                      style={{ width: `${percentile.percentile}%` }}
                    />
                    <span
                      className="adm-percentile-marker"
                      style={{ left: `${percentile.percentile}%` }}
                      title={`Your score: ${percentile.my_score}`}
                    />
                  </div>
                  <span className="adm-percentile-text">
                    Riskier than <strong>{percentile.percentile}%</strong> of {percentile.sample_size} users
                    {" · "}avg {percentile.mean}
                  </span>
                </div>
              )}

              {/* Dimensions */}
              {detail.dimensions?.length > 0 && (
                <section className="adm-section">
                  <h3 className="adm-section-title">Risk Dimensions</h3>
                  <div className="adm-dimensions">
                    {detail.dimensions.map((dim) => {
                      const dimScore = dim.score ?? 0;
                      const dimColor =
                        dimScore >= 75
                          ? "var(--risk-high)"
                          : dimScore >= 50
                          ? "var(--risk-medium)"
                          : "var(--accent)";
                      return (
                        <div key={dim.id} className="adm-dim">
                          <div className="adm-dim-header">
                            <span className="adm-dim-icon">
                              <DimensionIcon id={dim.id} />
                            </span>
                            <span className="adm-dim-label">{dim.label}</span>
                            <span
                              className="adm-dim-score"
                              style={{ color: dimColor }}
                            >
                              {dimScore}
                            </span>
                          </div>
                          <ScoreBar score={dimScore} color={dimColor} />
                          {dim.notes && (
                            <p className="adm-dim-notes">{dim.notes}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Trackers */}
              {detail.trackers?.length > 0 && (
                <section className="adm-section">
                  <h3 className="adm-section-title">
                    Known Trackers ({detail.trackers.length})
                  </h3>
                  <div className="adm-tags">
                    {detail.trackers.map((t, i) => (
                      <button
                        key={i}
                        className={`adm-tag adm-tag--${t.risk || "medium"} adm-tag--clickable`}
                        onClick={() => { onClose(); navigate(`/trackers?search=${encodeURIComponent(t.name)}`); }}
                        title={`View ${t.name} in tracker library`}
                      >
                        {t.name}
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Practices */}
              {detail.practices?.length > 0 && (
                <section className="adm-section">
                  <h3 className="adm-section-title">Data Practices</h3>
                  <ul className="adm-practices">
                    {detail.practices.map((p, i) => (
                      <li
                        key={i}
                        className={`adm-practice adm-practice--${p.risk || "medium"}`}
                      >
                        <span className="adm-practice-label">
                          {p.label || p.id}
                        </span>
                        {p.description && (
                          <span className="adm-practice-desc">
                            {p.description}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Extension domain data */}
              {extDomain && (
                <section className="adm-section adm-ext-section">
                  <h3 className="adm-section-title">
                    <span style={{ color: "var(--accent)" }}>⦿</span> Seen in your browser
                  </h3>
                  <div className="adm-ext-row">
                    <div className="adm-ext-stat">
                      <span className="adm-ext-num">{extDomain.visits}</span>
                      <span className="adm-ext-lbl">Visits</span>
                    </div>
                    <div className="adm-ext-stat">
                      <span className="adm-ext-num">{extDomain.unique_trackers ?? 0}</span>
                      <span className="adm-ext-lbl">Trackers</span>
                    </div>
                    <div className="adm-ext-stat">
                      <span
                        className="adm-ext-num"
                        style={{
                          color: extDomain.risk_level === "high" ? "var(--risk-high)"
                               : extDomain.risk_level === "medium" ? "var(--risk-medium)"
                               : "var(--risk-low)",
                        }}
                      >
                        {extDomain.risk_level || "low"}
                      </span>
                      <span className="adm-ext-lbl">Ext risk</span>
                    </div>
                    <a
                      href={`/domain/${encodeURIComponent(extDomain.domain)}`}
                      className="adm-ext-link"
                      onClick={(e) => e.stopPropagation()}
                    >
                      View domain →
                    </a>
                  </div>
                </section>
              )}

              {/* Footer */}
              <div className="adm-footer">
                {detail.url && (
                  <a
                    href={detail.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="adm-external-link"
                  >
                    Visit site <ExternalLink size={13} />
                  </a>
                )}
                {detail.last_analyzed_at && (
                  <span className="adm-analyzed-at">
                    Last analyzed:{" "}
                    {new Date(detail.last_analyzed_at).toLocaleString()}
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
