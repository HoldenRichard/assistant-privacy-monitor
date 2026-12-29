import logger from "../utils/logger.js";
// src/pages/UserProfileEditor.jsx
import { useEffect, useState, useMemo } from "react";
import { useParams, useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { apiGet, apiPut } from "../api/client";
import Loading from "../components/Loading";
import "./UserProfileEditor.css";

/* --------------------------------------------------
   BASE CONFIG (lowest level defaults)
   -------------------------------------------------- */

const BASE = {
  tracking: {
    crossSiteTracking: false,
    analytics: true,
    sessionReplay: false,
  },
  identifiers: {
    email: true,
    advertisingId: false,
    deviceFingerprint: false,
  },
  location: {
    coarseLocation: true,
    preciseLocation: false,
  },
  sensitive: {
    health: false,
    finance: false,
    biometrics: false,
  },
  advertising: {
    personalizedAds: false,
    contextualAds: true,
    thirdPartyAdNetworks: false,
  },
  sharing: {
    shareWithPartners: false,
    shareWithVendors: true,
    sellData: false,
  },
  modelSafety: {
    logChatsForTraining: false,
    retainPromptsForDebugging: true,
    allowThirdPartyModels: false,
  },
  retention: {
    logRetentionDays: 30,
    dataRetentionDays: 180,
  },
  description: "",
};

/* --------------------------------------------------
   MODE PRESETS
   -------------------------------------------------- */

const PRESETS = {
  relaxed: {
    tracking: {
      crossSiteTracking: true,
      analytics: true,
      sessionReplay: true,
    },
    identifiers: {
      email: true,
      advertisingId: true,
      deviceFingerprint: true,
    },
    location: {
      coarseLocation: true,
      preciseLocation: true,
    },
    sensitive: {
      health: true,
      finance: true,
      biometrics: false,
    },
    advertising: {
      personalizedAds: true,
      contextualAds: true,
      thirdPartyAdNetworks: true,
    },
    sharing: {
      shareWithPartners: true,
      shareWithVendors: true,
      sellData: false,
    },
    modelSafety: {
      logChatsForTraining: true,
      retainPromptsForDebugging: true,
      allowThirdPartyModels: true,
    },
    retention: {
      logRetentionDays: 365,
      dataRetentionDays: 365,
    },
  },

  balanced: {
    tracking: {
      crossSiteTracking: false,
      analytics: true,
      sessionReplay: false,
    },
    identifiers: {
      email: true,
      advertisingId: false,
      deviceFingerprint: false,
    },
    location: {
      coarseLocation: true,
      preciseLocation: false,
    },
    sensitive: {
      health: false,
      finance: false,
      biometrics: false,
    },
    advertising: {
      personalizedAds: true,
      contextualAds: true,
      thirdPartyAdNetworks: false,
    },
    sharing: {
      shareWithPartners: false,
      shareWithVendors: true,
      sellData: false,
    },
    modelSafety: {
      logChatsForTraining: false,
      retainPromptsForDebugging: true,
      allowThirdPartyModels: false,
    },
    retention: {
      logRetentionDays: 90,
      dataRetentionDays: 365,
    },
  },

  strict: {
    tracking: {
      crossSiteTracking: false,
      analytics: false,
      sessionReplay: false,
    },
    identifiers: {
      email: true,
      advertisingId: false,
      deviceFingerprint: false,
    },
    location: {
      coarseLocation: false,
      preciseLocation: false,
    },
    sensitive: {
      health: false,
      finance: false,
      biometrics: false,
    },
    advertising: {
      personalizedAds: false,
      contextualAds: true,
      thirdPartyAdNetworks: false,
    },
    sharing: {
      shareWithPartners: false,
      shareWithVendors: false,
      sellData: false,
    },
    modelSafety: {
      logChatsForTraining: false,
      retainPromptsForDebugging: true,
      allowThirdPartyModels: false,
    },
    retention: {
      logRetentionDays: 14,
      dataRetentionDays: 90,
    },
  },
};

/* --------------------------------------------------
   HELPERS
   -------------------------------------------------- */

function normalizeMode(mode) {
  if (!mode) return "balanced";
  return String(mode).toLowerCase();
}

function modeLabel(mode) {
  const m = normalizeMode(mode);
  if (m === "relaxed") return "Relaxed";
  if (m === "strict") return "Strict";
  if (m === "custom") return "Custom";
  return "Balanced";
}

function mergeDeep(base, override) {
  const result = Array.isArray(base) ? [...base] : { ...base };

  if (!override || typeof override !== "object") return result;

  for (const [key, value] of Object.entries(override)) {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      typeof result[key] === "object" &&
      result[key] !== null
    ) {
      result[key] = mergeDeep(result[key], value);
    } else {
      result[key] = value;
    }
  }

  return result;
}

/* RISK SUMMARY */
function computeSummary(config) {
  let score = 0;

  if (config.tracking.crossSiteTracking) score += 2;
  if (config.tracking.sessionReplay) score += 2;
  if (config.tracking.analytics) score += 1;

  if (config.identifiers.advertisingId) score += 2;
  if (config.identifiers.deviceFingerprint) score += 3;

  if (config.location.preciseLocation) score += 3;
  if (config.location.coarseLocation) score += 1;

  if (config.sensitive.health) score += 3;
  if (config.sensitive.finance) score += 3;
  if (config.sensitive.biometrics) score += 4;

  if (config.advertising.personalizedAds) score += 2;
  if (config.advertising.thirdPartyAdNetworks) score += 3;
  if (config.sharing.shareWithPartners) score += 2;
  if (config.sharing.sellData) score += 5;

  if (config.modelSafety.logChatsForTraining) score += 2;
  if (config.modelSafety.allowThirdPartyModels) score += 3;
  if (config.retention.dataRetentionDays > 365) score += 3;
  else if (config.retention.dataRetentionDays > 180) score += 1;

  let label = "Balanced risk";
  let blurb =
    "Good middle ground: useful personalization without giving everything away.";

  if (score <= 4) {
    label = "Locked-down";
    blurb =
      "Very strict. Great for privacy, but some apps may feel limited or ‘dumb’ in how they personalize.";
  } else if (score >= 15) {
    label = "Wide open";
    blurb =
      "Very data-friendly. You’ll get strong personalization, but your data is broadly shared and retained.";
  }

  return { score, label, blurb };
}

/* --------------------------------------------------
   COMPONENT
   -------------------------------------------------- */

export default function UserProfileEditor() {
  const { profileId } = useParams();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const [profileMeta, setProfileMeta] = useState(null);
  const [config, setConfig] = useState(BASE);

  const summary = useMemo(() => computeSummary(config), [config]);

  /* ★ NEW — inline editing state */
  const [editingName, setEditingName] = useState(false);
  const [tempName, setTempName] = useState("");

  /* -------------------- LOAD PROFILE -------------------- */

  async function loadProfile() {
    if (!profileId) {
      setError("No profile selected.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const row = await apiGet(`/api/settings/profile/${profileId}`);

      const mode = normalizeMode(row.mode);
      const preset = PRESETS[mode] || PRESETS.balanced;

      let userData = {};
      if (row.data) {
        if (typeof row.data === "string") {
          try {
            userData = JSON.parse(row.data);
          } catch {
            userData = {};
          }
        } else userData = row.data;
      }

      const merged = mergeDeep(mergeDeep(BASE, preset), userData);

      setProfileMeta({
        profile_id: row.profile_id,
        profile_name: row.profile_name,
        mode,
        is_active: row.is_active,
        description:
          (userData && userData.description) || row.description || "",
      });

      setTempName(row.profile_name); // ★ NEW
      setConfig(merged);
    } catch (err) {
      logger.error("Failed to load profile", err);
      setError("We couldn’t load that profile. Try again.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadProfile();
  }, [profileId]);

  /* -------------------- INLINE NAME EDIT SAVE -------------------- */

  function commitName() {
    if (!tempName.trim()) return;
    setProfileMeta((prev) => ({ ...prev, profile_name: tempName.trim() }));
    setEditingName(false);
  }

  function cancelName() {
    setTempName(profileMeta.profile_name);
    setEditingName(false);
  }

  /* -------------------- CHANGE HANDLERS -------------------- */

  function updateConfig(path, value) {
    setConfig((prev) => {
      const clone = structuredClone(prev);
      let cur = clone;
      for (let i = 0; i < path.length - 1; i++) {
        if (!cur[path[i]]) cur[path[i]] = {};
        cur = cur[path[i]];
      }
      cur[path[path.length - 1]] = value;
      return clone;
    });
  }

  function handleDescriptionChange(e) {
    const value = e.target.value;
    setConfig((prev) => ({ ...prev, description: value }));
    setProfileMeta((prev) => (prev ? { ...prev, description: value } : prev));
  }

  function handleModeClick(nextMode) {
    const m = normalizeMode(nextMode);
    setProfileMeta((prev) => (prev ? { ...prev, mode: m } : prev));

    const preset = PRESETS[m] || PRESETS.balanced;
    setConfig((prev) =>
      mergeDeep(mergeDeep(BASE, preset), { description: prev.description })
    );
  }

  /* -------------------- SAVE PROFILE -------------------- */

  async function handleSave(e) {
    e.preventDefault();
    if (!profileMeta) return;

    setSaving(true);
    setError(null);

    try {
      await apiPut(`/api/settings/${profileMeta.profile_id}`, {
        profile_name: profileMeta.profile_name,
        mode: profileMeta.mode,
        description: config.description || profileMeta.description || "",
        data: config,
      });

      toast.success("Profile saved.");
      navigate("/settings");
    } catch (err) {
      logger.error("Failed to save profile", err);
      setError("Could not save your changes. Please try again.");
      toast.error("Could not save profile.");
    } finally {
      setSaving(false);
    }
  }

  /* -------------------- RENDER HELPERS -------------------- */

  function renderToggle(label, path) {
    const current = path.reduce((o, k) => o && o[k], config);
    const checked = Boolean(current);

    return (
      <div className="upe-toggle-row">
        <div className="upe-toggle-text">
          <span className="upe-toggle-label">{label}</span>
        </div>
        <button
          type="button"
          className={"upe-toggle" + (checked ? " on" : "")}
          onClick={() => updateConfig(path, !checked)}
        >
          <span className="upe-toggle-thumb" />
        </button>
      </div>
    );
  }

  function renderRadioGroup(label, path, options) {
    const current = path.reduce((o, k) => o && o[k], config);

    return (
      <div className="upe-radio-group">
        <div className="upe-field-label">{label}</div>
        <div className="upe-radio-row">
          {options.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={
                "upe-pill" + (current === opt.value ? " upe-pill--active" : "")
              }
              onClick={() => updateConfig(path, opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    );
  }

  /* -------------------- RENDER -------------------- */

  if (loading) {
    return <Loading />;
  }

  if (!profileMeta) {
    return (
      <div className="upe-page">
        <header className="upe-header">
          <div className="upe-header-left">
            <h1>Profile editor</h1>
            <p className="upe-subtitle">No profile selected.</p>
          </div>
        </header>
        {error && <p className="upe-error">{error}</p>}
      </div>
    );
  }

  const currentModeLabel = modeLabel(profileMeta.mode);

  return (
    <div className="upe-page">
      <header className="upe-header">
        <div className="upe-header-left">

          {/* ★★★★★ INLINE EDITABLE PROFILE NAME ★★★★★ */}
          {!editingName ? (
            <h1 className="upe-title-editable">
              {profileMeta.profile_name}
              <span
                className="upe-edit-icon"
                onClick={() => setEditingName(true)}
                role="button"
                tabIndex={0}
                aria-label="Edit profile name"
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setEditingName(true); }}
              >
                ✏️
              </span>
            </h1>
          ) : (
            <div className="upe-edit-container">
              <input
                id="profile-name-input"
                className={`upe-edit-input${!tempName.trim() ? " upe-edit-input--invalid" : ""}`}
                value={tempName}
                autoFocus
                aria-label="Profile name"
                aria-invalid={!tempName.trim()}
                aria-describedby={!tempName.trim() ? "profile-name-error" : undefined}
                onChange={(e) => setTempName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitName();
                  if (e.key === "Escape") cancelName();
                }}
              />
              {!tempName.trim() && (
                <span id="profile-name-error" className="upe-field-error" role="alert">
                  Name cannot be empty.
                </span>
              )}
              <button className="upe-edit-save" onClick={commitName} disabled={!tempName.trim()}>✔</button>
              <button className="upe-edit-cancel" onClick={cancelName}>✖</button>
            </div>
          )}

          <p className="upe-subtitle">
            Tune how much data AssIstant and your connected apps can actually
            see. This is the “under the hood” view that powers the simple modes
            on your Settings page.
          </p>
        </div>

        <div className="upe-header-right">
          <div className="upe-mode-chips">
            {["relaxed", "balanced", "strict", "custom"].map((mode) => (
              <button
                key={mode}
                type="button"
                className={
                  "upe-mode-chip" +
                  (normalizeMode(profileMeta.mode) === mode
                    ? " upe-mode-chip--active"
                    : "")
                }
                onClick={() => handleModeClick(mode)}
              >
                {modeLabel(mode)}
              </button>
            ))}
          </div>
          <div className="upe-header-mode-label">
            {currentModeLabel} mode
          </div>
          {profileMeta.is_active && (
            <span className="upe-pill-tag">Active profile</span>
          )}
        </div>
      </header>

      <div className="upe-main-layout">

        {/* LEFT COLUMN */}
        <aside className="upe-left-column">
          <section className="upe-card upe-overview-card">
            <div className="upe-card-title-row">
              <h2 className="upe-card-title">Profile overview</h2>
            </div>

            <div className="upe-summary-main">
              <div className="upe-summary-text">
                <div className="upe-summary-label">{summary.label}</div>
                <p className="upe-summary-blurb">{summary.blurb}</p>
              </div>
              <div className="upe-summary-score">
                <span className="upe-score-number">{summary.score}</span>
                <span className="upe-score-caption">risk score</span>
              </div>
            </div>

            <div className="upe-overview-divider" />

            <div className="upe-overview-description">
              <label className="upe-label">
                <span>Profile description</span>
                <textarea
                  className="upe-textarea"
                  rows={3}
                  value={config.description || ""}
                  onChange={handleDescriptionChange}
                  placeholder='e.g. "Everyday browsing" or "Traveling on hotel Wi-Fi"'
                />
              </label>
            </div>
          </section>
        </aside>

        {/* RIGHT COLUMN — unchanged */}
        <main className="upe-right-column">
          {/* All your cards unchanged */}
          {/* Tracking */}
          <section className="upe-card">
            <h2 className="upe-card-title">Tracking &amp; analytics</h2>
            <p className="upe-section-help">Control how much tracking is allowed across sites and sessions.</p>
            <div className="upe-toggle-grid">
              {renderToggle("Allow cross-site tracking", ["tracking","crossSiteTracking"])}
              {renderToggle("Allow basic analytics", ["tracking","analytics"])}
              {renderToggle("Allow session replay / heatmaps", ["tracking","sessionReplay"])}
            </div>
          </section>

          {/* Identifiers */}
          <section className="upe-card">
            <h2 className="upe-card-title">Identifiers</h2>
            <p className="upe-section-help">Choose which identifiers can be used to tie activity back to you.</p>
            <div className="upe-toggle-grid">
              {renderToggle("Email address", ["identifiers","email"])}
              {renderToggle("Advertising ID", ["identifiers","advertisingId"])}
              {renderToggle("Device fingerprinting", ["identifiers","deviceFingerprint"])}
            </div>
          </section>

          {/* Location */}
          <section className="upe-card">
            <h2 className="upe-card-title">Location</h2>
            <p className="upe-section-help">Let apps see rough vs. precise location.</p>
            <div className="upe-toggle-grid">
              {renderToggle("Coarse location (city / region)", ["location","coarseLocation"])}
              {renderToggle("Precise GPS location", ["location","preciseLocation"])}
            </div>
          </section>

          {/* Sensitive */}
          <section className="upe-card">
            <h2 className="upe-card-title">Sensitive data</h2>
            <p className="upe-section-help">Allow or block use of health, finance, biometric data.</p>
            <div className="upe-toggle-grid">
              {renderToggle("Health data", ["sensitive","health"])}
              {renderToggle("Financial data", ["sensitive","finance"])}
              {renderToggle("Biometric identifiers", ["sensitive","biometrics"])}
            </div>
          </section>

          {/* Advertising */}
          <section className="upe-card">
            <h2 className="upe-card-title">Advertising &amp; sharing</h2>
            <p className="upe-section-help">Controls how your data is used by ad systems and partners.</p>
            <div className="upe-toggle-grid">
              {renderToggle("Personalized ads", ["advertising","personalizedAds"])}
              {renderToggle("Contextual ads", ["advertising","contextualAds"])}
              {renderToggle("Third-party ad networks", ["advertising","thirdPartyAdNetworks"])}
              {renderToggle("Share with partners", ["sharing","shareWithPartners"])}
              {renderToggle("Share with vendors", ["sharing","shareWithVendors"])}
              {renderToggle("Sell my data", ["sharing","sellData"])}
            </div>
          </section>

          {/* AI Safety */}
          <section className="upe-card">
            <h2 className="upe-card-title">AI model safety</h2>
            <p className="upe-section-help">How your data is used for AI evaluation or training.</p>
            <div className="upe-toggle-grid">
              {renderToggle("Log chats for training", ["modelSafety","logChatsForTraining"])}
              {renderToggle("Keep prompts for debugging", ["modelSafety","retainPromptsForDebugging"])}
              {renderToggle("Allow third-party models", ["modelSafety","allowThirdPartyModels"])}
            </div>
          </section>

          {/* Retention */}
          <section className="upe-card">
            <h2 className="upe-card-title">Data retention</h2>
            <p className="upe-section-help">How long logs and derived data are stored.</p>

            {renderRadioGroup("Log retention", ["retention","logRetentionDays"], [
              { value: 14, label: "2 weeks" },
              { value: 30, label: "30 days" },
              { value: 90, label: "90 days" },
              { value: 365, label: "1 year" },
            ])}

            {renderRadioGroup("Data retention (derived)", ["retention","dataRetentionDays"], [
              { value: 90, label: "90 days" },
              { value: 180, label: "6 months" },
              { value: 365, label: "1 year" },
              { value: 730, label: "2 years" },
            ])}
          </section>
        </main>
      </div>

      {/* FOOTER */}
      <footer className="upe-footer">
        {error && <p className="upe-error">{error}</p>}
        <div className="upe-footer-actions">
          <button className="upe-btn-secondary" onClick={() => navigate("/settings")} disabled={saving}>
            Back to settings
          </button>
          <button className="upe-btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </footer>
    </div>
  );
}
