import usePageTitle from "../hooks/usePageTitle.js";
import logger from "../utils/logger.js";
// src/pages/UserSettings.jsx
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { useCurrentUser } from "../hooks/useCurrentUser";
import { apiGet, apiPost, apiDelete, apiPut, fetchWithTimeout } from "../api/client";
import { addPasskey, passkeyError, passkeySupported } from "../utils/passkey.js";
import ConfirmModal from "../components/ConfirmModal";
import Loading from "../components/Loading";
import "./UserSettings.css";

function normalizeMode(mode) {
  if (!mode) return "balanced";
  return String(mode).toLowerCase();
}

function labelForMode(mode) {
  const m = normalizeMode(mode);
  if (m === "strict") return "Strict";
  if (m === "relaxed") return "Relaxed";
  if (m === "custom") return "Custom";
  if (m === "none") return "None";
  return "Balanced";
}

// Safely pull a human-readable description from the row
function extractDescription(profile) {
  if (!profile) return "";

  if (profile.description && typeof profile.description === "string") {
    return profile.description;
  }

  if (profile.data) {
    try {
      const parsed =
        typeof profile.data === "string"
          ? JSON.parse(profile.data)
          : profile.data;

      if (parsed && typeof parsed === "object" && parsed.description) {
        return String(parsed.description);
      }
    } catch {
      // ignore bad JSON
    }
  }

  return "";
}

export default function UserSettings() {
  usePageTitle("Settings");
  const navigate = useNavigate();
  const { user, loading: sessionLoading } = useCurrentUser();

  const [profiles, setProfiles] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyActiveId, setBusyActiveId] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [error, setError] = useState(null);
  const [importing, setImporting] = useState(false);
  const [passkeys, setPasskeys] = useState([]);
  const [registeringPasskey, setRegisteringPasskey] = useState(false);
  const [passkeyCountdown, setPasskeyCountdown] = useState(0);
  const passkeyTimerRef = useRef(null);
  const [flagRules, setFlagRules] = useState([]);
  const [newRule, setNewRule] = useState({ name: "", keyword: "", field: "event_type", severity: 2 });
  const [extKeys, setExtKeys] = useState([]);
  const [generatingKey, setGeneratingKey] = useState(false);
  const [newKeyValue, setNewKeyValue] = useState(null); // shown once after creation
  const [newKeyScope, setNewKeyScope] = useState("rw");
  const [exportingData, setExportingData] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [blocklist, setBlocklist] = useState([]);
  const [blocklistInput, setBlocklistInput] = useState("");
  const [formValues, setFormValues] = useState({
    profile_name: "",
    mode: "balanced",
    description: "",
  });

  async function loadProfiles(userId) {
    setLoading(true);
    setError(null);

    try {
      const res = await apiGet(`/api/settings/user/${userId}`);
      const arr = Array.isArray(res) ? res : [];

      setProfiles(arr);

      const active = arr.find((p) => p.is_active);
      setActiveId(active ? active.profile_id : null);
    } catch (err) {
      logger.error("Failed to load profiles", err);
      setError("Could not load your profiles. Try refreshing in a moment.");
      setProfiles([]);
      setActiveId(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) return;
    loadProfiles(user.user_id);
    loadPasskeys();
    loadFlagRules();
    loadExtKeys();
    loadBlocklist();
  }, [user, sessionLoading]);

  async function loadExtKeys() {
    try {
      const res = await apiGet("/api/extension/keys");
      setExtKeys(Array.isArray(res) ? res : []);
    } catch { setExtKeys([]); }
  }

  async function loadBlocklist() {
    try {
      const res = await apiGet("/api/user/blocklist");
      setBlocklist(Array.isArray(res) ? res : []);
    } catch { setBlocklist([]); }
  }

  async function handleAddToBlocklist(e) {
    e.preventDefault();
    const domain = blocklistInput.trim().toLowerCase();
    if (!domain) return;
    try {
      await apiPost("/api/user/blocklist", { domain });
      toast.success(`Blocked ${domain}`);
      setBlocklistInput("");
      loadBlocklist();
    } catch { toast.error("Failed to add domain"); }
  }

  async function handleRemoveFromBlocklist(domain) {
    try {
      await apiDelete(`/api/user/blocklist/${encodeURIComponent(domain)}`);
      toast.success(`Unblocked ${domain}`);
      setBlocklist((prev) => prev.filter((b) => b.domain !== domain));
    } catch { toast.error("Failed to remove domain"); }
  }

  function handleExportBlocklist() {
    const data = blocklist.map((b) => b.domain);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `blocklist-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleImportBlocklist(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const domains = JSON.parse(text);
      if (!Array.isArray(domains)) throw new Error("Expected array");
      let added = 0;
      for (const domain of domains) {
        if (typeof domain === "string" && domain.trim()) {
          await apiPost("/api/user/blocklist", { domain: domain.trim().toLowerCase() });
          added++;
        }
      }
      toast.success(`Imported ${added} domain${added !== 1 ? "s" : ""}`);
      loadBlocklist();
    } catch { toast.error("Invalid blocklist file"); }
    e.target.value = "";
  }

  async function handleGenerateKey() {
    setGeneratingKey(true);
    try {
      const res = await apiPost("/api/extension/keys", { label: "Browser Extension", scope: newKeyScope });
      setNewKeyValue(res.key);
      toast.success("API key generated — copy it now, it won't be shown again.");
      await loadExtKeys();
    } catch {
      toast.error("Failed to generate API key.");
    } finally {
      setGeneratingKey(false);
    }
  }

  async function handleRevokeKey(keyId) {
    try {
      await apiDelete(`/api/extension/keys/${keyId}`);
      toast.success("Key revoked.");
      setNewKeyValue(null);
      await loadExtKeys();
    } catch {
      toast.error("Could not revoke key.");
    }
  }

  async function loadFlagRules() {
    try {
      const res = await apiGet("/api/flag-rules");
      setFlagRules(Array.isArray(res) ? res : []);
    } catch { setFlagRules([]); }
  }

  async function handleAddRule(e) {
    e.preventDefault();
    if (!newRule.name.trim() || !newRule.keyword.trim()) {
      toast.error("Rule name and keyword are required");
      return;
    }
    try {
      await apiPost("/api/flag-rules", newRule);
      toast.success("Flag rule added");
      setNewRule({ name: "", keyword: "", field: "event_type", severity: 2 });
      await loadFlagRules();
    } catch { toast.error("Failed to add rule"); }
  }

  async function handleDeleteRule(ruleId) {
    try {
      await apiDelete(`/api/flag-rules/${ruleId}`);
      toast.success("Rule deleted");
      await loadFlagRules();
    } catch { toast.error("Failed to delete rule"); }
  }

  async function handleRunRules() {
    try {
      const res = await apiPost("/api/flag-rules/run", {});
      toast.success(`Rules applied — ${res.triggered} new flag${res.triggered === 1 ? "" : "s"} created`);
    } catch { toast.error("Failed to run rules"); }
  }

  async function loadPasskeys() {
    try {
      const res = await apiGet("/api/webauthn/credentials");
      setPasskeys(Array.isArray(res) ? res : []);
    } catch { setPasskeys([]); }
  }

  async function handleRegisterPasskey() {
    if (!passkeySupported) {
      toast.error("Your browser doesn't support passkeys.");
      return;
    }
    setRegisteringPasskey(true);
    // Start a 55s countdown — browser typically times out at 60s
    setPasskeyCountdown(55);
    passkeyTimerRef.current = setInterval(() => {
      setPasskeyCountdown((c) => {
        if (c <= 1) { clearInterval(passkeyTimerRef.current); return 0; }
        return c - 1;
      });
    }, 1000);
    try {
      await addPasskey();
      toast.success("Passkey registered.");
      await loadPasskeys();
    } catch (err) {
      logger.error("Passkey registration error:", err);
      toast.error(passkeyError(err));
    } finally {
      setRegisteringPasskey(false);
      setPasskeyCountdown(0);
      clearInterval(passkeyTimerRef.current);
    }
  }

  async function handleDeletePasskey(credId) {
    try {
      await apiDelete(`/api/webauthn/credentials/${credId}`);
      toast.success("Passkey removed.");
      await loadPasskeys();
    } catch {
      toast.error("Could not remove passkey.");
    }
  }

  function handleChange(e) {
    const { name, value } = e.target;
    setFormValues((prev) => ({ ...prev, [name]: value }));
  }

  async function handleSave(e) {
    e.preventDefault();
    if (!formValues.profile_name.trim() || !user) return;

    setSaving(true);
    setError(null);

    try {
      await apiPost("/api/settings", {
        user_id: user.user_id,
        profile_name: formValues.profile_name.trim(),
        mode: formValues.mode,
        description: formValues.description.trim(),
      });

      toast.success("Profile created.");
      await loadProfiles(user.user_id);
      setFormValues({
        profile_name: "",
        mode: "balanced",
        description: "",
      });
    } catch (err) {
      logger.error("Failed to create profile", err);
      setError("Could not create that profile. Please try again.");
      toast.error("Could not create profile.");
    } finally {
      setSaving(false);
    }
  }

  const handleDelete = (id) => setConfirmId(id);

  async function handleConfirmedDelete() {
    const id = confirmId;
    setConfirmId(null);
    try {
      await apiDelete(`/api/settings/${id}`);
      toast.success("Profile deleted.");
      await loadProfiles(user.user_id);
    } catch (err) {
      logger.error("Failed to delete profile", err);
      setError("Could not delete the profile. Please try again.");
      toast.error("Could not delete profile.");
    }
  }

  // ----------------------------------------
  // EXPORT profile as JSON
  // ----------------------------------------
  function handleExport(p) {
    const desc = extractDescription(p);
    let data = {};
    try {
      data = typeof p.data === "string" ? JSON.parse(p.data) : (p.data || {});
    } catch { /* ignore */ }

    const blob = new Blob(
      [JSON.stringify({ profile_name: p.profile_name, mode: p.mode, description: desc, data }, null, 2)],
      { type: "application/json" }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `profile-${p.profile_name.replace(/\s+/g, "_")}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // ----------------------------------------
  // IMPORT profile from JSON file
  // ----------------------------------------
  async function handleImport(e) {
    const file = e.target.files?.[0];
    if (!file || !user) return;

    setImporting(true);
    setError(null);

    try {
      const text = await file.text();
      const parsed = JSON.parse(text);

      const profile_name = (parsed.profile_name || "Imported Profile").trim();
      const mode = parsed.mode || "balanced";
      const description = parsed.description || "";

      await apiPost("/api/settings", {
        user_id: user.user_id,
        profile_name,
        mode,
        description,
      });

      toast.success(`Profile "${profile_name}" imported.`);
      await loadProfiles(user.user_id);
    } catch (err) {
      logger.error("Import failed:", err);
      setError("Could not import profile — check the JSON format.");
      toast.error("Import failed.");
    } finally {
      setImporting(false);
      // reset file input so same file can be re-imported
      e.target.value = "";
    }
  }

  async function makeActive(id) {
    setBusyActiveId(id);
    setError(null);

    try {
      await apiPut(`/api/settings/set-active/${id}`);
      setActiveId(id);
      toast.success("Active profile updated.");
      await loadProfiles(user.user_id);
    } catch (err) {
      logger.error("Failed to set active profile", err);
      setError("Could not activate that profile. Please try again.");
      toast.error("Could not activate profile.");
    } finally {
      setBusyActiveId(null);
    }
  }

  async function handleExportData() {
    setExportingData(true);
    try {
      const res = await fetchWithTimeout("/api/user/export", { credentials: "include" }, 30000);
      if (!res.ok) { toast.error("Export failed"); return; }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `assistant-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Data exported.");
    } catch { toast.error("Export failed."); }
    finally { setExportingData(false); }
  }

  async function handleDeleteAccount() {
    setDeletingAccount(true);
    try {
      const res = await fetchWithTimeout("/api/user/me", {
        method: "DELETE",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "DELETE_MY_ACCOUNT" }),
      }, 15000);
      if (res.ok) {
        toast.success("Account deleted. Goodbye.");
        setTimeout(() => navigate("/"), 1500);
      } else {
        const j = await res.json().catch(() => ({}));
        toast.error(j.error || "Deletion failed.");
      }
    } catch { toast.error("Network error during deletion."); }
    finally { setDeletingAccount(false); setDeleteConfirmOpen(false); }
  }

  if (sessionLoading || loading) {
    return <Loading />;
  }

  return (
    <div className="user-settings-page">
      <ConfirmModal
        isOpen={confirmId !== null}
        title="Delete profile?"
        message="This profile will be permanently removed. This cannot be undone."
        confirmLabel="Delete"
        onConfirm={handleConfirmedDelete}
        onCancel={() => setConfirmId(null)}
        danger
      />

      <header className="usp-header">
        <h1>Your Privacy Settings</h1>
        <p className="usp-subtitle">
          Switch between different privacy profiles. Use the editor to fine-tune
          how much data your apps and AI tools can see.
        </p>
        {profiles.length > 0 && (
          <p className="usp-meta">
            You currently have{" "}
            <strong>{profiles.length}</strong>{" "}
            {profiles.length === 1 ? "profile" : "profiles"} —{" "}
            {activeId ? "one is active." : "none is active yet."}
          </p>
        )}
        {error && <p className="usp-error" role="alert" aria-live="polite">{error}</p>}
      </header>

      {/* Profiles list */}
      <section className="usp-profiles">
        {profiles.length === 0 ? (
          <p className="usp-empty">
            You don't have any profiles yet. Create one below to start
            controlling your privacy.
          </p>
        ) : (
          profiles.map((p) => {
            const desc = extractDescription(p);

            return (
              <article
                key={p.profile_id}
                className={
                  "usp-card" +
                  (p.profile_id === activeId ? " usp-card--active" : "")
                }
              >
                <div className="usp-card-header">
                  <div>
                    <h2>{p.profile_name || "(unnamed profile)"}</h2>
                    <p className="usp-card-sub">
                      Mode: <span>{labelForMode(p.mode)}</span>
                    </p>
                    {p.is_active && (
                      <p className="usp-card-sub">
                        <span className="usp-pill">Active profile</span>
                      </p>
                    )}
                  </div>
                </div>

                {desc && <p className="usp-card-desc">{desc}</p>}

                <div className="usp-actions">
                  {p.profile_id !== activeId && (
                    <button
                      className="usp-btn"
                      disabled={busyActiveId === p.profile_id}
                      onClick={() => makeActive(p.profile_id)}
                    >
                      {busyActiveId === p.profile_id ? "Setting…" : "Set active"}
                    </button>
                  )}

                  <button
                    className="usp-btn"
                    onClick={() =>
                      navigate(`/settings/profile/${p.profile_id}`)
                    }
                  >
                    Edit
                  </button>

                  <button
                    className="usp-btn"
                    onClick={() => handleExport(p)}
                    title="Download this profile as JSON"
                  >
                    Export
                  </button>

                  {!p.is_active && (
                    <button
                      className="usp-btn usp-btn-danger"
                      onClick={() => handleDelete(p.profile_id)}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </article>
            );
          })
        )}
      </section>

      {/* Passkeys */}
      {passkeySupported && (
        <section className="usp-editor" style={{ paddingBottom: 0 }}>
          <h2>Passkeys</h2>
          <p className="usp-editor-sub">
            Passkeys are the only way to sign in, so keep a spare on another device. Works with
            Face ID, Touch ID, Windows Hello, or a hardware security key.
          </p>
          {passkeys.length > 0 && (
            <ul style={{ margin: "0 0 12px", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8 }}>
              {passkeys.map((pk) => (
                <li key={pk.id} style={{ display: "flex", alignItems: "center", gap: 12, fontSize: "0.85rem", color: "var(--text-muted)" }}>
                  <span>
                    Passkey #{pk.id}
                    {pk.transports && pk.transports.length > 0 && (
                      <> · {pk.transports.join(", ")}</>
                    )}
                    {" · "}Registered {pk.created_at ? new Date(pk.created_at).toLocaleDateString() : "unknown"}
                  </span>
                  <button
                    className="usp-btn usp-btn-danger"
                    style={{ padding: "3px 10px", fontSize: "0.75rem" }}
                    onClick={() => handleDeletePasskey(pk.id)}
                    disabled={passkeys.length === 1}
                    title={passkeys.length === 1 ? "Add another passkey before removing your only one" : undefined}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button
            className="usp-btn-primary"
            style={{ width: "auto" }}
            onClick={handleRegisterPasskey}
            disabled={registeringPasskey}
          >
            {registeringPasskey
              ? passkeyCountdown > 0
                ? `Waiting for authenticator… (${passkeyCountdown}s)`
                : "Waiting for authenticator…"
              : "Register new passkey"}
          </button>
        </section>
      )}

      {/* Import profile */}
      <section className="usp-editor" style={{ paddingBottom: 0 }}>
        <h2>Import profile</h2>
        <p className="usp-editor-sub">
          Upload a previously exported profile JSON to restore it.
        </p>
        <label className="usp-import-label">
          <input
            type="file"
            accept=".json,application/json"
            onChange={handleImport}
            disabled={importing}
            style={{ display: "none" }}
          />
          <span className="usp-btn" style={{ cursor: "pointer" }}>
            {importing ? "Importing…" : "Choose JSON file"}
          </span>
        </label>
      </section>

      {/* Custom flag rules (B1) */}
      <section className="usp-editor">
        <h2>Custom Flag Rules</h2>
        <p className="usp-editor-sub">
          Create keyword-based rules that auto-flag matching events in your logs.
        </p>

        {flagRules.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            {flagRules.map((rule) => (
              <div key={rule.rule_id} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8, padding: "8px 12px", background: "rgba(255,102,0,0.07)", borderRadius: 10, border: "1px solid rgba(255,102,0,0.18)" }}>
                <span style={{ flex: 1, fontWeight: 600, fontSize: "0.875rem" }}>{rule.name}</span>
                <span style={{ fontSize: "0.78rem", color: "var(--text-muted)" }}>
                  {rule.field} contains "{rule.keyword}" · sev {rule.severity}
                </span>
                <button
                  className="usp-btn"
                  style={{ padding: "4px 10px", fontSize: "0.75rem", color: "var(--risk-high)", border: "1px solid rgba(255,92,122,0.3)", borderRadius: 8, background: "transparent", cursor: "pointer" }}
                  onClick={() => handleDeleteRule(rule.rule_id)}
                >
                  Delete
                </button>
              </div>
            ))}
            <button className="usp-btn" onClick={handleRunRules} style={{ marginTop: 6 }}>
              Run rules now
            </button>
          </div>
        )}

        <form className="usp-form" onSubmit={handleAddRule}>
          <label>
            Rule name
            <input
              value={newRule.name}
              onChange={(e) => setNewRule((r) => ({ ...r, name: e.target.value }))}
              placeholder="e.g. Location share alert"
            />
          </label>
          <label>
            Keyword to match
            <input
              value={newRule.keyword}
              onChange={(e) => setNewRule((r) => ({ ...r, keyword: e.target.value }))}
              placeholder="e.g. location, camera, microphone"
            />
          </label>
          <label>
            Match field
            <select
              value={newRule.field}
              onChange={(e) => setNewRule((r) => ({ ...r, field: e.target.value }))}
              style={{ marginTop: 6, borderRadius: 8, border: "1px solid rgba(255,255,255,0.1)", background: "rgba(0,0,0,0.3)", color: "var(--text-primary)", padding: "8px 12px" }}
            >
              <option value="event_type">Event type</option>
              <option value="event_details">Event details</option>
            </select>
          </label>
          <label>
            Severity (1=low, 2=medium, 3=high)
            <input
              type="number"
              min="1"
              max="3"
              value={newRule.severity}
              onChange={(e) => setNewRule((r) => ({ ...r, severity: Number(e.target.value) }))}
            />
          </label>
          <div className="usp-buttons">
            <button type="submit" className="usp-btn-primary">Add rule</button>
          </div>
        </form>
      </section>

      {/* Browser Extension API Keys */}
      <section className="usp-editor">
        <h2>Browser Extension</h2>
        <p className="usp-editor-sub">
          Generate an API key to connect the AssIstant browser extension to your
          account. Load this project's{" "}
          <code style={{ fontSize: "0.8rem", color: "var(--accent)" }}>extension</code>{" "}
          folder in Chrome (Developer mode → Load unpacked).
        </p>

        {newKeyValue && (
          <div style={{ margin: "12px 0", padding: "12px 14px", background: "rgba(34,197,94,0.08)", border: "1px solid rgba(34,197,94,0.2)", borderRadius: 10 }}>
            <p style={{ fontSize: "0.78rem", color: "var(--text-muted)", marginBottom: 6 }}>
              Copy this key now — it won't be shown again.
            </p>
            <code style={{ fontSize: "0.78rem", color: "var(--risk-low)", wordBreak: "break-all", display: "block" }}>
              {newKeyValue}
            </code>
            <button
              className="usp-btn"
              style={{ marginTop: 8, fontSize: "0.75rem" }}
              onClick={() => {
                navigator.clipboard.writeText(newKeyValue);
                toast.success("Copied to clipboard.");
              }}
            >
              Copy
            </button>
          </div>
        )}

        {extKeys.length > 0 && (
          <div style={{ marginBottom: 14 }}>
            {extKeys.map((k) => (
              <div key={k.key_id} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8, padding: "8px 12px", background: "rgba(255,102,0,0.07)", borderRadius: 10, border: "1px solid rgba(255,102,0,0.18)" }}>
                <span style={{ flex: 1, fontSize: "0.875rem", fontWeight: 600 }}>{k.label || "Extension Key"}</span>
                <span style={{ fontSize: "0.68rem", fontWeight: 700, padding: "1px 7px", borderRadius: 99, background: k.scope === "r" ? "rgba(96,165,250,0.1)" : "rgba(255,102,0,0.1)", color: k.scope === "r" ? "#60a5fa" : "var(--accent)", border: `1px solid ${k.scope === "r" ? "rgba(96,165,250,0.2)" : "rgba(255,102,0,0.2)"}` }}>{k.scope === "r" ? "read-only" : "read-write"}</span>
                <span style={{ fontSize: "0.78rem", color: "var(--text-muted)", fontFamily: "monospace" }}>{k.key_prefix}••••</span>
                {k.created_at && (
                  <span style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                    {new Date(k.created_at).toLocaleDateString()}
                  </span>
                )}
                <button
                  className="usp-btn"
                  aria-label={`Revoke API key ${k.label || k.key_id}`}
                  style={{ padding: "4px 10px", fontSize: "0.75rem", color: "var(--risk-high)", border: "1px solid rgba(255,92,122,0.3)", borderRadius: 8, background: "transparent", cursor: "pointer" }}
                  onClick={() => handleRevokeKey(k.key_id)}
                >
                  Revoke
                </button>
              </div>
            ))}
          </div>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <select
            aria-label="API key scope"
            style={{ padding: "7px 10px", background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, color: "var(--text-primary)", fontSize: "0.83rem", cursor: "pointer" }}
            value={newKeyScope}
            onChange={(e) => setNewKeyScope(e.target.value)}
          >
            <option value="rw">Read-write (sends events)</option>
            <option value="r">Read-only (stats/history only)</option>
          </select>
          <button
            className="usp-btn-primary"
            style={{ width: "auto" }}
            onClick={handleGenerateKey}
            disabled={generatingKey}
          >
            {generatingKey ? "Generating…" : "Generate API key"}
          </button>
        </div>

        <div style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid rgba(255,255,255,0.07)" }}>
          <p style={{ fontSize: "0.82rem", color: "var(--text-muted)", marginBottom: 10 }}>
            Download a CSV of all your extension page-visit data (timestamps, domains, tracker counts, flags).
          </p>
          <a
            href="/api/extension/export-csv"
            download
            className="usp-btn"
            style={{ display: "inline-block", textDecoration: "none" }}
          >
            Download extension data (CSV)
          </a>
        </div>
      </section>

      {/* Ignored Domains (Blocklist) */}
      <section className="usp-editor">
        <h2>Ignored Domains</h2>
        <p className="usp-editor-sub">
          Domains in this list won't be synced to your dashboard by the extension.
        </p>

        <form style={{ display: "flex", gap: 10, marginBottom: 16 }} onSubmit={handleAddToBlocklist}>
          <input
            className="usp-input"
            aria-label="Domain to ignore"
            placeholder="example.com"
            value={blocklistInput}
            onChange={(e) => setBlocklistInput(e.target.value)}
            style={{ fontFamily: "monospace", flex: 1 }}
          />
          <button className="usp-btn-primary" type="submit" style={{ width: "auto" }}>
            Add
          </button>
        </form>

        {blocklist.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 14 }}>
            {blocklist.map((b) => (
              <div key={b.domain} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 12px", background: "rgba(255,255,255,0.03)", borderRadius: 8, border: "1px solid rgba(255,255,255,0.07)" }}>
                <code style={{ flex: 1, fontSize: "0.82rem", color: "var(--text-primary)" }}>{b.domain}</code>
                <button
                  className="usp-btn"
                  aria-label={`Remove ${b.domain} from ignored domains`}
                  style={{ padding: "3px 10px", fontSize: "0.75rem", color: "var(--risk-high)", border: "1px solid rgba(255,92,122,0.3)", borderRadius: 6, background: "transparent", cursor: "pointer" }}
                  onClick={() => handleRemoveFromBlocklist(b.domain)}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button className="usp-btn" onClick={handleExportBlocklist} disabled={blocklist.length === 0}>
            Export blocklist (JSON)
          </button>
          <label className="usp-btn" style={{ cursor: "pointer" }}>
            Import blocklist
            <input type="file" accept=".json" style={{ display: "none" }} onChange={handleImportBlocklist} />
          </label>
        </div>
      </section>

      {/* GDPR Data Export */}
      <section className="usp-editor">
        <h2>Export Your Data</h2>
        <p className="usp-editor-sub">
          Download a complete copy of all your data — apps, logs, flags, snapshots, chat history, and notifications — as a JSON file.
        </p>
        <button
          className="usp-btn-primary"
          style={{ width: "auto" }}
          onClick={handleExportData}
          disabled={exportingData}
        >
          {exportingData ? "Preparing export…" : "Download all my data (JSON)"}
        </button>
      </section>

      {/* Create new profile */}
      <section className="usp-editor">
        <h2>Create new profile</h2>
        <p className="usp-editor-sub">
          Start with a mode, then jump into the profile editor later if you want
          full control.
        </p>

        <form className="usp-form" onSubmit={handleSave}>
          <label>
            Profile name
            <input
              name="profile_name"
              value={formValues.profile_name}
              onChange={handleChange}
              placeholder="e.g. Everyday browsing"
              required
            />
          </label>

          <div className="usp-mode-group">
            <span className="usp-mode-label">Mode</span>
            <div className="usp-mode-options">
              {["relaxed", "balanced", "strict", "custom"].map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={
                    "usp-mode-pill" +
                    (formValues.mode === mode ? " usp-mode-pill--active" : "")
                  }
                  aria-pressed={formValues.mode === mode}
                  onClick={() =>
                    setFormValues((prev) => ({ ...prev, mode }))
                  }
                >
                  {labelForMode(mode)}
                </button>
              ))}
            </div>
          </div>

          <label>
            Description
            <textarea
              name="description"
              value={formValues.description}
              onChange={handleChange}
              rows={3}
              placeholder="Optional: What is this profile for?"
            />
          </label>

          <div className="usp-buttons">
            <button
              type="submit"
              className="usp-btn-primary"
              disabled={saving}
            >
              {saving ? "Saving…" : "Create profile"}
            </button>
          </div>
        </form>
      </section>
      {/* Danger Zone */}
      <section className="usp-editor" style={{ border: "1px solid rgba(255,92,122,0.25)", borderRadius: 14 }}>
        <h2 style={{ color: "var(--risk-high)" }}>Danger Zone</h2>
        <p className="usp-editor-sub">
          Permanently delete your account and all associated data. This action cannot be undone.
        </p>
        {!deleteConfirmOpen ? (
          <button
            className="usp-btn usp-btn-danger"
            onClick={() => setDeleteConfirmOpen(true)}
          >
            Delete my account
          </button>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "14px", background: "rgba(255,92,122,0.07)", borderRadius: 10, border: "1px solid rgba(255,92,122,0.2)" }}>
            <p style={{ margin: 0, fontSize: "0.875rem", color: "var(--risk-high)", fontWeight: 600 }}>
              Are you absolutely sure? This will delete all your apps, logs, flags, chat history, and your account.
            </p>
            <div style={{ display: "flex", gap: 10 }}>
              <button
                className="usp-btn usp-btn-danger"
                onClick={handleDeleteAccount}
                disabled={deletingAccount}
              >
                {deletingAccount ? "Deleting…" : "Yes, permanently delete everything"}
              </button>
              <button
                className="usp-btn"
                onClick={() => setDeleteConfirmOpen(false)}
                disabled={deletingAccount}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
