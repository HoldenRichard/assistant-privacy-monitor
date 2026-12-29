// src/pages/PrivacyRulesPage.jsx
// Admin unified view: Custom Trackers + Custom Flag Rules

import { useEffect, useState } from "react";
import { apiGet } from "../api/client";
import Loading from "../components/Loading";
import toast from "react-hot-toast";
import "./PrivacyRulesPage.css";

const CATEGORIES = ["analytics", "advertising", "fingerprinting", "session_replay", "social"];

function formatDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

// ── Custom Trackers Tab ──────────────────────────────────────────────────────
function TrackersTab() {
  const [trackers, setTrackers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ name: "", domain: "", category: "analytics", description: "", privacy_policy_url: "" });
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const data = await apiGet("/api/admin/custom-trackers");
      setTrackers(Array.isArray(data) ? data : []);
    } catch { toast.error("Failed to load trackers"); }
    finally { setLoading(false); }
  }

  useEffect(() => { load(); }, []);

  async function handleAdd(e) {
    e.preventDefault();
    if (!form.name.trim() || !form.domain.trim()) { toast.error("Name and domain required"); return; }
    setSaving(true);
    try {
      const res = await fetch("/api/admin/custom-trackers", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (res.status === 409) { toast.error("Domain already exists"); return; }
      if (!res.ok) throw new Error();
      toast.success(`Added ${form.domain}`);
      setForm({ name: "", domain: "", category: "analytics", description: "", privacy_policy_url: "" });
      load();
    } catch { toast.error("Failed to add tracker"); }
    finally { setSaving(false); }
  }

  async function handleDelete(id, domain) {
    try {
      await fetch(`/api/admin/custom-trackers/${id}`, { method: "DELETE", credentials: "include" });
      toast.success(`Removed ${domain}`);
      setTrackers((prev) => prev.filter((t) => t.tracker_id !== id));
    } catch { toast.error("Failed to delete"); }
  }

  return (
    <>
      <form className="prp-form" onSubmit={handleAdd}>
        <div className="prp-form-row">
          <input className="prp-input" placeholder="Tracker name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className="prp-input prp-input--mono" placeholder="domain.com" value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value.toLowerCase().trim() })} />
          <select className="prp-select" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c.replace("_", " ")}</option>)}
          </select>
          <button className="prp-add-btn" type="submit" disabled={saving}>{saving ? "Adding…" : "+ Add"}</button>
        </div>
        <div className="prp-form-row">
          <input className="prp-input" style={{ flex: 2 }} placeholder="Description (optional)" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <input className="prp-input" style={{ flex: 2 }} placeholder="Privacy policy URL (optional)" value={form.privacy_policy_url} onChange={(e) => setForm({ ...form, privacy_policy_url: e.target.value })} />
        </div>
      </form>

      {loading ? <Loading /> : trackers.length === 0 ? (
        <p className="prp-empty">No custom trackers yet.</p>
      ) : (
        <table className="prp-table">
          <thead>
            <tr>{["Name", "Domain", "Category", "Description", "Policy", "Added by", "Created", ""].map((h) => <th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {trackers.map((t) => (
              <tr key={t.tracker_id}>
                <td className="prp-name">{t.name}</td>
                <td className="prp-mono">{t.domain}</td>
                <td><span className={`prp-cat prp-cat--${t.category}`}>{t.category.replace("_", " ")}</span></td>
                <td className="prp-muted prp-truncate" title={t.description}>{t.description || "—"}</td>
                <td className="prp-muted">{t.privacy_policy_url ? <a href={t.privacy_policy_url} target="_blank" rel="noopener noreferrer" className="prp-link">Policy ↗</a> : "—"}</td>
                <td className="prp-muted">{t.username || "—"}</td>
                <td className="prp-muted">{formatDate(t.created_at)}</td>
                <td><button className="prp-del-btn" onClick={() => handleDelete(t.tracker_id, t.domain)}>✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

// ── Flag Rules Tab ────────────────────────────────────────────────────────────
function FlagRulesTab() {
  const [rules, setRules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ name: "", keyword: "", field: "event_type", severity: 2, user_id: "" });
  const [users, setUsers] = useState([]);
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      // Fetch all flag rules across all users (admin endpoint)
      const [rulesData, usersData] = await Promise.all([
        apiGet("/api/admin/flag-rules"),
        apiGet("/api/admin/users"),
      ]);
      setRules(Array.isArray(rulesData) ? rulesData : []);
      setUsers(Array.isArray(usersData) ? usersData : []);
    } catch { toast.error("Failed to load flag rules"); }
    finally { setLoading(false); }
  }

  useEffect(() => { load(); }, []);

  async function handleAdd(e) {
    e.preventDefault();
    if (!form.name.trim() || !form.keyword.trim()) { toast.error("Name and keyword required"); return; }
    setSaving(true);
    try {
      const res = await fetch("/api/admin/flag-rules", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (!res.ok) throw new Error();
      toast.success("Rule added");
      setForm({ name: "", keyword: "", field: "event_type", severity: 2, user_id: "" });
      load();
    } catch { toast.error("Failed to add rule"); }
    finally { setSaving(false); }
  }

  async function handleDelete(id) {
    try {
      await fetch(`/api/admin/flag-rules/${id}`, { method: "DELETE", credentials: "include" });
      toast.success("Rule deleted");
      setRules((prev) => prev.filter((r) => r.rule_id !== id));
    } catch { toast.error("Failed to delete"); }
  }

  return (
    <>
      <form className="prp-form" onSubmit={handleAdd}>
        <div className="prp-form-row">
          <input className="prp-input" placeholder="Rule name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input className="prp-input" placeholder="Keyword to match" value={form.keyword} onChange={(e) => setForm({ ...form, keyword: e.target.value })} />
          <select className="prp-select" value={form.field} onChange={(e) => setForm({ ...form, field: e.target.value })}>
            <option value="event_type">Event type</option>
            <option value="event_details">Event details</option>
          </select>
          <select className="prp-select" value={form.severity} onChange={(e) => setForm({ ...form, severity: Number(e.target.value) })}>
            <option value={1}>Low (1)</option>
            <option value={2}>Medium (2)</option>
            <option value={3}>High (3)</option>
          </select>
          <select className="prp-select" value={form.user_id} onChange={(e) => setForm({ ...form, user_id: e.target.value })}>
            <option value="">All users</option>
            {users.map((u) => <option key={u.user_id} value={u.user_id}>{u.username}</option>)}
          </select>
          <button className="prp-add-btn" type="submit" disabled={saving}>{saving ? "Adding…" : "+ Add"}</button>
        </div>
      </form>

      {loading ? <Loading /> : rules.length === 0 ? (
        <p className="prp-empty">No flag rules yet.</p>
      ) : (
        <table className="prp-table">
          <thead>
            <tr>{["Name", "Keyword", "Field", "Severity", "User", "Created", ""].map((h) => <th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {rules.map((r) => (
              <tr key={r.rule_id}>
                <td className="prp-name">{r.name}</td>
                <td className="prp-mono">{r.keyword}</td>
                <td className="prp-muted">{r.field}</td>
                <td><span className={`prp-sev prp-sev--${r.severity}`}>{["", "low", "medium", "high"][r.severity] || r.severity}</span></td>
                <td className="prp-muted">{r.username || "—"}</td>
                <td className="prp-muted">{formatDate(r.created_at)}</td>
                <td><button className="prp-del-btn" onClick={() => handleDelete(r.rule_id)}>✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────
const TABS = [
  { key: "trackers", label: "Custom Trackers" },
  { key: "rules", label: "Flag Rules" },
];

export default function PrivacyRulesPage() {
  const [tab, setTab] = useState("trackers");

  return (
    <div className="prp-page admin-page">
      <header className="admin-page-header">
        <h1>Privacy Rules</h1>
        <p>Manage custom tracker definitions and automated flag rules.</p>
      </header>

      <div className="prp-tabs">
        {TABS.map(({ key, label }) => (
          <button
            key={key}
            className={`prp-tab ${tab === key ? "prp-tab--active" : ""}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="prp-tab-body">
        {tab === "trackers" ? <TrackersTab /> : <FlagRulesTab />}
      </div>
    </div>
  );
}
