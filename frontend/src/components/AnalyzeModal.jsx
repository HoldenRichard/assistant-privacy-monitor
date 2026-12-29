// src/components/AnalyzeModal.jsx
import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { analyzeApp } from "../api/analyzeApp";
import logger from "../utils/logger.js";
import { apiGet, apiPost } from "../api/client";

export default function AnalyzeAppModal({
  isOpen,
  onClose,
  onAnalyzed,
  userApps = [], // pass user's apps for avg-risk comparison
}) {
  const [appName, setAppName] = useState("");
  const [url, setUrl] = useState("");
  const [category, setCategory] = useState("");
  const [autoCategory, setAutoCategory] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const [showDetails, setShowDetails] = useState(false);
  const [catalogHits, setCatalogHits] = useState([]);
  const [showCatalog, setShowCatalog] = useState(false);
  const catalogTimer = useRef(null);

  // -----------------------------
  // CATEGORY AUTODETECTOR
  // -----------------------------
  useEffect(() => {
    if (!appName.trim()) {
      setAutoCategory("");
      return;
    }

    const lower = appName.toLowerCase();

    if (
      lower.includes("chat") ||
      lower.includes("snap") ||
      lower.includes("gram") ||
      lower.includes("social")
    ) {
      setAutoCategory("social");
    } else if (
      lower.includes("bank") ||
      lower.includes("cash") ||
      lower.includes("crypto") ||
      lower.includes("wallet")
    ) {
      setAutoCategory("finance");
    } else if (
      lower.includes("shop") ||
      lower.includes("cart") ||
      lower.includes("store")
    ) {
      setAutoCategory("shopping");
    } else if (
      lower.includes("note") ||
      lower.includes("task") ||
      lower.includes("todo") ||
      lower.includes("calendar")
    ) {
      setAutoCategory("productivity");
    } else {
      setAutoCategory("");
    }
  }, [appName]);

  // Debounced catalog search
  useEffect(() => {
    clearTimeout(catalogTimer.current);
    if (appName.trim().length < 2) { setCatalogHits([]); setShowCatalog(false); return; }
    catalogTimer.current = setTimeout(async () => {
      try {
        const hits = await apiGet(`/api/app-metadata-search?q=${encodeURIComponent(appName.trim())}`);
        setCatalogHits(Array.isArray(hits) ? hits.slice(0, 5) : []);
        setShowCatalog(Array.isArray(hits) && hits.length > 0);
      } catch { /* silent */ }
    }, 300);
    return () => clearTimeout(catalogTimer.current);
  }, [appName]);

  async function handleQuickAdd(hit) {
    setShowCatalog(false);
    setIsSubmitting(true);
    try {
      await apiPost("/api/user-apps/add-from-catalog", { metadata_id: hit.metadata_id });
      toast.success(`Added "${hit.display_name}" from catalog`);
      window.dispatchEvent(new CustomEvent("risk-updated"));
      if (onAnalyzed) onAnalyzed({ app: hit });
      handleClose();
    } catch (err) {
      toast.error(err.message?.split("—")[1]?.trim() || "Could not add app");
    } finally {
      setIsSubmitting(false);
    }
  }

  const resolvedCategory = category || autoCategory || "";

  // -----------------------------
  // AVERAGE USER RISK CALC
  // -----------------------------
  const avgRisk = (() => {
    if (!Array.isArray(userApps) || userApps.length === 0) return null;

    let sum = 0;
    let count = 0;

    userApps.forEach((app) => {
      if (app.last_risk_score != null) {
        sum += Number(app.last_risk_score);
        count++;
      }
    });

    if (count === 0) return null;
    return Math.round(sum / count);
  })();

  const compareRisk = (score) => {
    if (!avgRisk) return null;
    const diff = score - avgRisk;
    if (diff === 0) return "Matches your average analyzed app.";
    if (diff > 0)
      return `+${diff} points higher than your average analyzed app.`;
    return `${diff} points lower than your average analyzed app.`;
  };

  // -----------------------------
  // SUBMIT HANDLER
  // -----------------------------
  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setIsSubmitting(true);
    setShowDetails(false);

    try {
      const payload = {
        app_name: appName.trim(),
        url: url.trim() || null,
        category: resolvedCategory || null,
      };

      const res = await analyzeApp(payload);
      setResult(res);
      setShowDetails(false);
      toast.success(`Analysis complete — ${appName.trim()} scored ${res?.risk?.score ?? "?"}.`);

      // Notify dashboard / risk bubble to refresh
      window.dispatchEvent(new CustomEvent("risk-updated"));

      if (onAnalyzed) {
        onAnalyzed(res);
      }
    } catch (err) {
      logger.error("Analyze app failed:", err);
      const msg =
        (err && err.message) ||
        "Failed to analyze app. Please try again in a moment.";
      setError(msg);
      toast.error("Analysis failed. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // -----------------------------
  // CLOSE HANDLER
  // -----------------------------
  const handleClose = () => {
    setAppName("");
    setUrl("");
    setCategory("");
    setAutoCategory("");
    setError("");
    setResult(null);
    setShowDetails(false);
    onClose();
  };

  // Escape key closes modal
  useEffect(() => {
    if (!isOpen) return;
    function handleKey(e) {
      if (e.key === "Escape" && !isSubmitting) handleClose();
    }
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [isOpen, isSubmitting]);

  if (!isOpen) return null;

  // Safely resolve summaries even if backend hasn't been upgraded yet
  const shortSummary =
    result?.risk?.summary_short || result?.risk?.summary || "";
  const longSummary =
    result?.risk?.summary_long || result?.risk?.summary_short || "";

  return (
    <div className="modal-overlay">
      <div className="modal-card modal-card-dark">
        {/* Header */}
        <div className="modal-header">
          <h2 className="modal-title">Analyze New App</h2>
          <button className="modal-close-btn" onClick={handleClose}>
            ✕
          </button>
        </div>

        <div className="modal-body">
          {/* Input form */}
          <form onSubmit={handleSubmit} className="modal-form">
            {/* App Name */}
            <div className="form-row">
              <label className="form-label">
                App Name<span className="required">*</span>
              </label>
              <input
                type="text"
                className="form-input"
                value={appName}
                onChange={(e) => setAppName(e.target.value)}
                placeholder="e.g. TikTok, Instagram, CoolMath"
                required
              />
            </div>

            {/* Catalog suggestions dropdown */}
            {showCatalog && catalogHits.length > 0 && (
              <div className="catalog-dropdown">
                <p className="catalog-dropdown-label">From catalog — click to add instantly:</p>
                {catalogHits.map((hit) => (
                  <button
                    key={hit.metadata_id}
                    type="button"
                    className="catalog-dropdown-item"
                    onClick={() => handleQuickAdd(hit)}
                  >
                    <span className="catalog-item-name">{hit.display_name}</span>
                    {hit.category && <span className="catalog-item-cat">{hit.category}</span>}
                    {hit.default_risk_level && <span className={`catalog-item-risk risk-${hit.default_risk_level}`}>{hit.default_risk_level}</span>}
                  </button>
                ))}
                <button type="button" className="catalog-dropdown-dismiss" onClick={() => setShowCatalog(false)}>
                  Analyze as new instead ↓
                </button>
              </div>
            )}

            {/* URL */}
            <div className="form-row">
              <label className="form-label">Site URL (optional)</label>
              <input
                type="url"
                className="form-input"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com"
              />
            </div>

            {/* Category */}
            <div className="form-row">
              <label className="form-label">Category</label>
              <select
                className="form-input"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                <option value="">
                  {autoCategory
                    ? `Suggested: ${autoCategory}`
                    : "Select category"}
                </option>
                <option value="social">Social</option>
                <option value="productivity">Productivity</option>
                <option value="shopping">Shopping</option>
                <option value="finance">Finance</option>
                <option value="other">Other</option>
              </select>
            </div>

            {error && <div className="form-error">{error}</div>}

            {/* Buttons */}
            <div className="modal-footer">
              <button
                type="button"
                className="btn-secondary"
                onClick={handleClose}
                disabled={isSubmitting}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-primary"
                disabled={isSubmitting || !appName.trim()}
              >
                {isSubmitting ? "Analyzing..." : "Run Analysis"}
              </button>
            </div>
          </form>

          {/* RESULTS SECTION */}
          {result && result.risk && (
            <div className="analysis-result-section">
              {/* Summary Card */}
              <div className="analysis-summary-card">
                <h3 className="section-title">Risk Summary</h3>

                <p className="app-name-line">
                  <span className="app-name-strong">
                    {result.app?.display_name || appName}
                  </span>
                  <span className="app-category-pill">
                    {result.app?.category || resolvedCategory || "Uncategorized"}
                  </span>
                </p>

                <p className={`risk-pill risk-${result.risk.level}`}>
                  Score: {result.risk.score} ({result.risk.level})
                </p>

                {/* Comparison vs average */}
                {avgRisk && (
                  <p className="compare-risk-text">
                    {compareRisk(result.risk.score)}
                  </p>
                )}

                {/* Short summary */}
                {shortSummary && (
                  <p className="risk-summary-text">{shortSummary}</p>
                )}

                {/* Toggle for long explanation */}
                {longSummary && longSummary !== shortSummary && (
                  <div className="details-toggle-row">
                    <button
                      type="button"
                      className="btn-text"
                      onClick={() => setShowDetails((v) => !v)}
                    >
                      {showDetails ? "Hide detailed explanation" : "View details"}
                    </button>
                  </div>
                )}

                {showDetails && longSummary && (
                  <div className="risk-long-summary">
                    <p>{longSummary}</p>
                  </div>
                )}
              </div>

              {/* Dimensions */}
              {Array.isArray(result.risk.dimensions) &&
                result.risk.dimensions.length > 0 && (
                  <div className="risk-dimensions-grid">
                    {result.risk.dimensions.map((dim) => (
                      <div key={dim.id} className="risk-dimension-card">
                        <div className="dimension-header">
                          <span className="dimension-label">{dim.label}</span>
                          <span className="dimension-score">
                            {dim.score}/100
                          </span>
                        </div>
                        {dim.notes && (
                          <p className="dimension-notes">{dim.notes}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}

              {/* Trackers */}
              {Array.isArray(result.trackers) &&
                result.trackers.length > 0 && (
                  <div className="trackers-section">
                    <h3 className="section-title">Known Trackers</h3>
                    <ul className="tracker-list">
                      {result.trackers.map((t, idx) => (
                        <li key={idx} className="tracker-pill">
                          <span className="tracker-name">{t.name}</span>
                          {t.type && (
                            <span className="tracker-type">{t.type}</span>
                          )}
                          {t.risk && (
                            <span
                              className={`tracker-risk tracker-${t.risk}`}
                            >
                              {t.risk}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

              {/* Practices */}
              {Array.isArray(result.practices) &&
                result.practices.length > 0 && (
                  <div className="practices-section">
                    <h3 className="section-title">Data Practices</h3>
                    <ul className="practice-list">
                      {result.practices.map((p) => (
                        <li key={p.id} className="practice-item">
                          <div className="practice-header">
                            <span className="practice-label">{p.label}</span>
                            {p.risk && (
                              <span
                                className={`practice-risk practice-${p.risk}`}
                              >
                                {p.risk}
                              </span>
                            )}
                          </div>
                          {p.description && (
                            <p className="practice-description">
                              {p.description}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
