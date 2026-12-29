import usePageTitle from "../hooks/usePageTitle.js";
// src/pages/AppsPage.jsx
import { useEffect, useState } from "react";
import { apiGet, apiPost } from "../api/client";
import Loading from "../components/Loading";
import toast from "react-hot-toast";
import "../admin/admin-base.css";
import "../admin/admin-page.css";
import "../admin/admin-table.css";

function riskLabel(score) {
  if (score == null) return "Unknown";
  const n = Number(score);
  if (Number.isNaN(n)) return "Unknown";
  if (n <= 3) return "Low";
  if (n <= 7) return "Medium";
  return "High";
}

function riskClass(score) {
  if (score == null) return "tag-neutral";
  const n = Number(score);
  if (Number.isNaN(n)) return "tag-neutral";
  if (n <= 3) return "tag-low";
  if (n <= 7) return "tag-medium";
  return "tag-high";
}

const EMPTY_FORM = { display_name: "", canonical_url: "", privacy_policy_url: "", category: "", trackers: "", practices: "" };

export default function AppsPage() {
  usePageTitle("Admin — Apps");
  const [apps, setApps] = useState(null);
  const [flagCounts, setFlagCounts] = useState({});
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [bulkReanalyzing, setBulkReanalyzing] = useState(false);

  async function loadApps() {
    const [appsResult, flagsResult] = await Promise.allSettled([
      apiGet("/api/apps?limit=500"),
      apiGet("/api/apps/flag-count"),
    ]);
    const appsData = appsResult.status === "fulfilled" ? appsResult.value.rows : [];
    const counts = {};
    if (flagsResult.status === "fulfilled") {
      (flagsResult.value || []).forEach((row) => { counts[row.name] = row.flag_count; });
    }
    setApps(appsData);
    setFlagCounts(counts);
  }

  useEffect(() => { loadApps(); }, []);

  async function handleSubmitApp(e) {
    e.preventDefault();
    if (!form.display_name.trim()) { toast.error("App name is required"); return; }
    setSubmitting(true);
    try {
      const trackers = form.trackers.split(",").map((s) => s.trim()).filter(Boolean);
      const practices = form.practices.split(",").map((s) => s.trim()).filter(Boolean);
      await apiPost("/api/admin/submit-app", { ...form, trackers, practices });
      toast.success("App added to catalog");
      setForm(EMPTY_FORM);
      setShowForm(false);
      await loadApps();
    } catch (err) {
      toast.error(err.message || "Failed to submit app");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleBulkCatalogReanalyze() {
    if (!apps || apps.length === 0) return;
    setBulkReanalyzing(true);
    try {
      const res = await fetch("/api/admin/reanalyze-catalog", {
        method: "POST",
        credentials: "include",
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.success(data.message || `Queued re-analysis for ${apps.length} apps`);
        await loadApps();
      } else {
        const err = await res.json().catch(() => ({}));
        toast.error(err.error || "Bulk re-analysis failed");
      }
    } catch {
      toast.error("Could not reach backend");
    } finally {
      setBulkReanalyzing(false);
    }
  }

  if (apps === null) return <Loading />;

  return (
    <section className="admin-page">
      <header className="admin-page-header">
        <h1 className="admin-page-title">Apps & Integrations</h1>
        <p className="admin-page-subtitle">
          Overview of connected apps and their baseline privacy risk.
        </p>
      </header>

      <div className="admin-section">
        <div className="admin-section-header">
          <div>
            <h2 className="admin-section-title">App catalog</h2>
            <p className="admin-section-subtitle">
              Showing {apps.length} app{apps.length === 1 ? "" : "s"}.
            </p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            {apps.length > 0 && (
              <button
                className="admin-btn"
                onClick={handleBulkCatalogReanalyze}
                disabled={bulkReanalyzing}
                title="Re-run privacy analysis for every app in the catalog"
              >
                {bulkReanalyzing ? "Re-analyzing…" : "↻ Re-analyze all"}
              </button>
            )}
            <button
              className="admin-btn admin-btn--primary"
              onClick={() => setShowForm((v) => !v)}
            >
              {showForm ? "Cancel" : "+ Submit app"}
            </button>
          </div>
        </div>

        {showForm && (
          <form className="admin-submit-form" onSubmit={handleSubmitApp}>
            <div className="admin-form-row">
              <label className="admin-form-label">App name *</label>
              <input
                className="admin-search-input"
                value={form.display_name}
                onChange={(e) => setForm((f) => ({ ...f, display_name: e.target.value }))}
                placeholder="e.g. TikTok"
              />
            </div>
            <div className="admin-form-row">
              <label className="admin-form-label">Canonical URL</label>
              <input
                className="admin-search-input"
                value={form.canonical_url}
                onChange={(e) => setForm((f) => ({ ...f, canonical_url: e.target.value }))}
                placeholder="https://tiktok.com"
              />
            </div>
            <div className="admin-form-row">
              <label className="admin-form-label">Privacy policy URL</label>
              <input
                className="admin-search-input"
                value={form.privacy_policy_url}
                onChange={(e) => setForm((f) => ({ ...f, privacy_policy_url: e.target.value }))}
                placeholder="https://tiktok.com/privacy"
              />
            </div>
            <div className="admin-form-row">
              <label className="admin-form-label">Category</label>
              <input
                className="admin-search-input"
                value={form.category}
                onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                placeholder="Social, Finance, Health…"
              />
            </div>
            <div className="admin-form-row">
              <label className="admin-form-label">Known trackers (comma-separated)</label>
              <input
                className="admin-search-input"
                value={form.trackers}
                onChange={(e) => setForm((f) => ({ ...f, trackers: e.target.value }))}
                placeholder="Google Analytics, Facebook Pixel…"
              />
            </div>
            <div className="admin-form-row">
              <label className="admin-form-label">Privacy practices (comma-separated)</label>
              <input
                className="admin-search-input"
                value={form.practices}
                onChange={(e) => setForm((f) => ({ ...f, practices: e.target.value }))}
                placeholder="sells data, location tracking…"
              />
            </div>
            <button
              type="submit"
              className="admin-btn admin-btn--primary"
              disabled={submitting}
            >
              {submitting ? "Submitting…" : "Add app"}
            </button>
          </form>
        )}

        {apps.length === 0 ? (
          <p className="admin-empty-state">No apps in the system yet.</p>
        ) : (
          <div className="admin-table-wrapper">
            <table className="admin-table admin-table--compact">
              <thead>
                <tr>
                  <th>ID</th>
                  <th>App</th>
                  <th>Category</th>
                  <th>Base risk</th>
                  <th>Flags</th>
                </tr>
              </thead>
              <tbody>
                {apps.map((app) => {
                  const flags = flagCounts[app.name] ?? 0;
                  const risk = riskLabel(app.base_risk_level);
                  return (
                    <tr key={app.app_id}>
                      <td className="admin-cell-id">{app.app_id}</td>
                      <td>{app.name}</td>
                      <td>{app.category || "—"}</td>
                      <td>
                        <span className={`admin-tag ${riskClass(app.base_risk_level)}`}>
                          {risk}
                        </span>
                      </td>
                      <td>
                        {flags === 0 ? (
                          <span className="admin-pill admin-pill--neutral">
                            0 flags
                          </span>
                        ) : (
                          <span className="admin-pill admin-pill--alert">
                            {flags} flag{flags === 1 ? "" : "s"}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
