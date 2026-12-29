// src/pages/CustomTrackersPage.jsx
// Admin UI to manage custom tracker definitions

import { useEffect, useState } from "react";
import { apiGet } from "../api/client";
import Loading from "../components/Loading";
import toast from "react-hot-toast";
import "./CustomTrackersPage.css";

const CATEGORIES = ["analytics", "advertising", "fingerprinting", "session_replay", "social"];

function formatDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export default function CustomTrackersPage() {
  const [trackers, setTrackers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ name: "", domain: "", category: "analytics", description: "", privacy_policy_url: "" });
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const data = await apiGet("/api/admin/custom-trackers");
      setTrackers(Array.isArray(data) ? data : []);
    } catch {
      toast.error("Failed to load custom trackers");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  async function handleAdd(e) {
    e.preventDefault();
    if (!form.name.trim() || !form.domain.trim()) {
      toast.error("Name and domain are required");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/admin/custom-trackers", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (res.status === 409) { toast.error("Domain already exists"); return; }
      if (!res.ok) throw new Error(res.statusText);
      toast.success(`Added ${form.domain}`);
      setForm({ name: "", domain: "", category: "analytics", description: "", privacy_policy_url: "" });
      load();
    } catch {
      toast.error("Failed to add tracker");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id, domain) {
    try {
      await fetch(`/api/admin/custom-trackers/${id}`, {
        method: "DELETE", credentials: "include",
      });
      toast.success(`Removed ${domain}`);
      setTrackers((prev) => prev.filter((t) => t.tracker_id !== id));
    } catch {
      toast.error("Failed to delete");
    }
  }

  return (
    <div className="ctp-page admin-page">
      <header className="admin-page-header">
        <h1>Custom Trackers</h1>
        <p>Add tracker domains that aren't in the built-in list. The extension will pick these up on next load.</p>
      </header>

      {/* Add form */}
      <form className="ctp-form" onSubmit={handleAdd}>
        <div className="ctp-form-row">
          <input
            className="ctp-input"
            placeholder="Tracker name (e.g. DoubleClick)"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
          <input
            className="ctp-input ctp-input--mono"
            placeholder="domain.com"
            value={form.domain}
            onChange={(e) => setForm({ ...form, domain: e.target.value.toLowerCase().trim() })}
          />
          <select
            className="ctp-select"
            value={form.category}
            onChange={(e) => setForm({ ...form, category: e.target.value })}
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>{c.replace("_", " ")}</option>
            ))}
          </select>
          <button className="ctp-add-btn" type="submit" disabled={saving}>
            {saving ? "Adding…" : "+ Add Tracker"}
          </button>
        </div>
        <div className="ctp-form-row">
          <input
            className="ctp-input"
            style={{ flex: 2 }}
            placeholder="Description (optional)"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
          <input
            className="ctp-input"
            style={{ flex: 2 }}
            placeholder="Privacy policy URL (optional)"
            value={form.privacy_policy_url}
            onChange={(e) => setForm({ ...form, privacy_policy_url: e.target.value })}
          />
        </div>
      </form>

      {loading ? (
        <Loading />
      ) : trackers.length === 0 ? (
        <div className="ctp-empty">
          <p>No custom trackers yet. Add one above and the extension will use it on next startup.</p>
        </div>
      ) : (
        <table className="ctp-table">
          <thead>
            <tr>
              {["Name", "Domain", "Category", "Description", "Policy", "Added by", "Created", ""].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {trackers.map((t) => (
              <tr key={t.tracker_id}>
                <td className="ctp-name">{t.name}</td>
                <td className="ctp-domain">{t.domain}</td>
                <td><span className={`ctp-cat ctp-cat--${t.category}`}>{t.category.replace("_", " ")}</span></td>
                <td className="ctp-muted" style={{ maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={t.description}>{t.description || "—"}</td>
                <td className="ctp-muted">{t.privacy_policy_url ? <a href={t.privacy_policy_url} target="_blank" rel="noopener noreferrer" style={{ color: "var(--accent)", fontSize: "0.75rem" }}>Policy ↗</a> : "—"}</td>
                <td className="ctp-muted">{t.username || "—"}</td>
                <td className="ctp-muted">{formatDate(t.created_at)}</td>
                <td>
                  <button
                    className="ctp-del-btn"
                    onClick={() => handleDelete(t.tracker_id, t.domain)}
                    title="Delete"
                  >✕</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
