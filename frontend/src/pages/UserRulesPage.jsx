// src/pages/UserRulesPage.jsx
// User-scoped flag rules manager — create/delete custom flag trigger rules

import { useEffect, useState } from "react";
import { apiGet } from "../api/client";
import { useCurrentUser } from "../hooks/useCurrentUser";
import Loading from "../components/Loading";
import toast from "react-hot-toast";
import "./UserRulesPage.css";

const SEV_LABEL = ["", "Low", "Medium", "High"];

function formatDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export default function UserRulesPage() {
  const { user, loading: sessionLoading } = useCurrentUser();
  const [rules, setRules] = useState(null);
  const [form, setForm] = useState({ name: "", keyword: "", field: "event_type", severity: 2 });
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const data = await apiGet("/api/flag-rules");
      setRules(Array.isArray(data) ? data : []);
    } catch { toast.error("Could not load rules"); setRules([]); }
  }

  useEffect(() => {
    if (!sessionLoading && user) load();
  }, [user, sessionLoading]);

  async function handleAdd(e) {
    e.preventDefault();
    if (!form.name.trim() || !form.keyword.trim()) { toast.error("Name and keyword required"); return; }
    setSaving(true);
    try {
      const res = await fetch("/api/flag-rules", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (!res.ok) throw new Error();
      toast.success("Rule added");
      setForm({ name: "", keyword: "", field: "event_type", severity: 2 });
      load();
    } catch { toast.error("Failed to add rule"); }
    finally { setSaving(false); }
  }

  async function handleDelete(id) {
    try {
      await fetch(`/api/flag-rules/${id}`, { method: "DELETE", credentials: "include" });
      toast.success("Rule deleted");
      setRules((prev) => prev.filter((r) => r.rule_id !== id));
    } catch { toast.error("Failed to delete"); }
  }

  async function handleRunAll() {
    try {
      const res = await fetch("/api/flag-rules/run", { method: "POST", credentials: "include" });
      const json = await res.json();
      toast.success(`Ran rules — ${json.triggered ?? 0} flag(s) triggered`);
    } catch { toast.error("Failed to run rules"); }
  }

  if (sessionLoading || rules === null) return <Loading />;

  return (
    <div className="urp-page user-page">
      <header className="user-page-header">
        <h1 className="user-page-title">Privacy Rules</h1>
        <p className="user-page-subtitle">
          Define keywords that automatically raise privacy flags when matched in your event logs.
        </p>
      </header>

      <form className="urp-form" onSubmit={handleAdd}>
        <input
          className="urp-input"
          placeholder="Rule name"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
        <input
          className="urp-input"
          placeholder="Keyword to match"
          value={form.keyword}
          onChange={(e) => setForm({ ...form, keyword: e.target.value })}
        />
        <select
          className="urp-select"
          value={form.field}
          onChange={(e) => setForm({ ...form, field: e.target.value })}
        >
          <option value="event_type">Event type</option>
          <option value="event_details">Event details</option>
        </select>
        <select
          className="urp-select"
          value={form.severity}
          onChange={(e) => setForm({ ...form, severity: Number(e.target.value) })}
        >
          <option value={1}>Low severity</option>
          <option value={2}>Medium severity</option>
          <option value={3}>High severity</option>
        </select>
        <button className="urp-btn-primary" type="submit" disabled={saving}>
          {saving ? "Adding…" : "+ Add rule"}
        </button>
      </form>

      {rules.length === 0 ? (
        <div className="user-empty-state">
          <p className="user-empty-title">No rules yet</p>
          <p className="user-empty-body">Add a keyword rule above. Whenever it matches an event, a privacy flag will be raised automatically.</p>
        </div>
      ) : (
        <>
          <div className="urp-actions-row">
            <span className="urp-count">{rules.length} rule{rules.length !== 1 ? "s" : ""}</span>
            <button className="urp-btn" onClick={handleRunAll}>Run all rules now</button>
          </div>

          <div className="urp-list">
            {rules.map((r) => (
              <div key={r.rule_id} className="urp-rule-card">
                <div className="urp-rule-body">
                  <span className="urp-rule-name">{r.name}</span>
                  <span className="urp-rule-meta">
                    Match <code className="urp-code">{r.keyword}</code> in{" "}
                    <span className="urp-field">{r.field.replace("_", " ")}</span>
                  </span>
                  <span className="urp-rule-date">Created {formatDate(r.created_at)}</span>
                </div>
                <div className="urp-rule-right">
                  <span className={`urp-sev urp-sev--${r.severity}`}>{SEV_LABEL[r.severity]}</span>
                  <button
                    className="urp-del-btn"
                    onClick={() => handleDelete(r.rule_id)}
                    title="Delete rule"
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
