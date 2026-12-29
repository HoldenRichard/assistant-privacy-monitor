import usePageTitle from "../hooks/usePageTitle.js";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import logger from "../utils/logger.js";
import { apiGet, apiPost } from "../api/client";
import { getSummary } from "../api/summary.js";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import RiskScoreBubble from "../components/RiskScoreBubble";
import {
  Shield,
  Flag,
  ScrollText,
  AppWindow,
  Activity,
  Image,
  Sparkles,
  Eye,
  Wifi,
  TrendingUp,
  BookOpen,
} from "lucide-react";

import "./UserDashboard.css";

// ── Tracker category donut (inline SVG, no deps) ─────────────────────────────
const CAT_COLORS = {
  fingerprinting: "#c084fc",
  session_replay: "#ffa24c",
  advertising:    "#ff5c7a",
  social:         "#34d399",
  analytics:      "#60a5fa",
  other:          "#64748b",
};

function TrackerDonut({ counts }) {
  const entries = Object.entries(counts).filter(([, v]) => v > 0);
  if (!entries.length) return null;
  const total = entries.reduce((s, [, v]) => s + v, 0);
  const R = 22; const C = 2 * Math.PI * R;
  let offset = 0;
  const slices = entries.map(([cat, val]) => {
    const pct = val / total;
    const dash = pct * C;
    const gap = C - dash;
    const slice = { cat, val, dash, gap, offset, color: CAT_COLORS[cat] || CAT_COLORS.other };
    offset += dash;
    return slice;
  });
  return (
    <div className="ext-donut-wrap">
      <svg width="54" height="54" viewBox="0 0 54 54">
        <circle cx="27" cy="27" r={R} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="8" />
        {slices.map((s) => (
          <circle
            key={s.cat}
            cx="27" cy="27" r={R}
            fill="none"
            stroke={s.color}
            strokeWidth="8"
            strokeDasharray={`${s.dash} ${s.gap}`}
            strokeDashoffset={-s.offset}
            style={{ transform: "rotate(-90deg)", transformOrigin: "27px 27px" }}
          />
        ))}
      </svg>
      <div className="ext-donut-legend">
        {slices.map((s) => (
          <span key={s.cat} className="ext-legend-item">
            <span className="ext-legend-dot" style={{ background: s.color }} />
            <span className="ext-legend-label">{s.cat.replace("_", " ")}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export default function UserDashboard() {
  usePageTitle("Dashboard");
  const navigate = useNavigate();

  const [user, setUser] = useState(null);
  const [logs, setLogs] = useState([]);
  const [flags, setFlags] = useState([]);
  const [settings, setSettings] = useState([]);
  const [snapshots, setSnapshots] = useState([]);
  const [assistant, setAssistant] = useState(null);

  const [extStats, setExtStats] = useState(null);
  const [topDomains, setTopDomains] = useState(null);
  const [weeklyDigest, setWeeklyDigest] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [assistantError, setAssistantError] = useState(null);

  useEffect(() => {
    async function load() {
      try {
        const session = await apiGet("/api/session");

        if (!session.authenticated) {
          navigate("/login");
          return;
        }

        const userId = session.user.user_id;

        // Use session data directly for user info — the /api/users/:id endpoint
        // is admin-only and would 403 for regular users.
        setUser(session.user);

        const [logsRes, settingsRes, snapRes, flagsRes] =
          await Promise.allSettled([
            apiGet(`/api/logs/user/${userId}`),
            apiGet("/api/settings"),
            apiGet("/api/snapshots"),
            apiGet(`/api/flags/user/${userId}`),
          ]);

        if (logsRes.status === "fulfilled") setLogs(logsRes.value || []);
        if (flagsRes.status === "fulfilled") setFlags(flagsRes.value || []);
        if (settingsRes.status === "fulfilled") setSettings(settingsRes.value || []);
        if (snapRes.status === "fulfilled") setSnapshots(snapRes.value || []);

        // Fire-and-forget — Claude API can take 10-30s, don't block page render
        getSummary()
          .then(setAssistant)
          .catch((err) => {
            logger.error("Assistant summary error:", err);
            setAssistantError(err.message);
          });

        // Extension stats + top domains + weekly digest (all best-effort)
        apiGet("/api/extension/stats").then(setExtStats).catch(() => {});
        apiGet("/api/extension/top-domains?days=7&limit=5").then(setTopDomains).catch(() => {});
        apiGet(`/api/logs/user/${userId}`).then((allLogs) => {
          const digest = (allLogs || []).find((l) => l.event_type === "weekly_digest");
          if (digest) setWeeklyDigest(digest);
        }).catch(() => {});
        apiGet("/api/notifications").then(setNotifications).catch(() => {});
      } catch (err) {
        logger.error("User dashboard load error:", err);
        setLoadError(err.message || "Failed to load dashboard.");
      } finally {
        setLoading(false);
      }
    }

    load();
  }, [navigate]);

  // Refresh assistant summary + ext stats when analysis completes anywhere
  useEffect(() => {
    function onRiskUpdated() {
      getSummary().then(setAssistant).catch(() => {});
      apiGet("/api/extension/stats").then(setExtStats).catch(() => {});
    }
    window.addEventListener("risk-updated", onRiskUpdated);
    return () => window.removeEventListener("risk-updated", onRiskUpdated);
  }, []);

  const activeProfile =
    settings.find((s) => s.is_active) || settings[0] || null;

  const latestSnapshot =
    snapshots.length > 0 ? snapshots[snapshots.length - 1] : null;

  const lastLogs = logs.slice(-3).reverse();

  /* ----------------------------
     REAL Assistant Risk (true score)
     ---------------------------- */
  const assistantRisk = assistant?.risk ?? {};
  const assistantScore =
    typeof assistantRisk.score === "number" ? assistantRisk.score : null;
  const assistantLevel = assistantRisk.level ?? "unknown";
  const assistantLevelLabel = assistantLevel.toUpperCase();

  const assistantFlags7d = assistant?.flag_summary?.total_flags ?? 0;
  const assistantFlags24h = assistant?.flag_summary?.total_flags_24h ?? 0;
  const assistantEvents24h = assistant?.activity?.logs_last_24h ?? 0;
  const assistantProfiles = settings.length;

  const assistantTrendDirection = assistantRisk?.trend?.direction || null;
  const assistantTrendDelta =
    typeof assistantRisk?.trend?.delta === "number"
      ? assistantRisk.trend.delta
      : null;

  const assistantLastUpdated =
    assistant?.last_updated || assistant?.timestamp || null;

  const assistantSummaryLine =
    assistant?.narrative?.short ||
    "AssIstant is watching your digital footprint and surfacing risky behavior before it becomes a problem.";

  const [quickApp, setQuickApp] = useState("");
  const [quickAnalyzing, setQuickAnalyzing] = useState(false);

  async function handleQuickAnalyze(e) {
    e.preventDefault();
    const name = quickApp.trim();
    if (!name) return;
    setQuickAnalyzing(true);
    try {
      const data = await apiPost("/api/analyze-app", { app_name: name });
      toast.success(`"${name}" analyzed — risk: ${data.risk_level || "scored"}`);
      setQuickApp("");
      window.dispatchEvent(new CustomEvent("risk-updated"));
    } catch (err) {
      toast.error(err.status === 429 ? "Rate limit — wait a moment" : "Analysis failed");
    } finally {
      setQuickAnalyzing(false);
    }
  }

  function formatTimestamp(ts) {
    if (!ts) return "—";
    if (typeof ts === "string") {
      if (ts.includes(" ")) return ts;
      return ts.replace("T", " ").split(".")[0];
    }
    return String(ts);
  }

  /* ------------------ SKELETON STATE ------------------ */

  if (loading) {
    return (
      <div className="user-dashboard">
        <header className="ud-header">
          <div className="skeleton-line lg" />
          <div className="skeleton-line sm" />
        </header>

        <div className="ud-card assistant-hero skeleton-block">
          <div className="skeleton-line md" />
          <div className="skeleton-line lg" />
          <div className="skeleton-line md" />
        </div>

        <div className="ud-grid">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="ud-card skeleton-block">
              <div className="skeleton-line md" />
              <div className="skeleton-line lg" />
              <div className="skeleton-line sm" />
            </div>
          ))}
        </div>

        <div className="risk-bubble-skeleton skeleton-circle" />
      </div>
    );
  }

  if (loadError || !user) {
    return (
      <div className="user-dashboard">
        <header className="ud-header">
          <h1 className="ud-title">Privacy Cockpit</h1>
        </header>
        <div className="ud-card" style={{ padding: "24px", color: "var(--text-muted)" }}>
          {loadError || "Could not load your dashboard. Try refreshing."}
        </div>
      </div>
    );
  }

  /* ------------------ REAL DASHBOARD ------------------ */

  return (
    <div className="user-dashboard">
      <header className="ud-header fade-in-up">
        <h1 className="ud-title">Your Privacy Cockpit</h1>
        <p className="ud-subtitle">
          {[user.username, user.email].filter(Boolean).join(" - ")}
        </p>
      </header>

      {/* WEEKLY DIGEST BANNER */}
      {weeklyDigest && (
        <div className="ud-digest-banner fade-in-up">
          <span className="ud-digest-icon">📋</span>
          <span className="ud-digest-text">{weeklyDigest.details}</span>
        </div>
      )}

      {/* RISK SPIKE NOTIFICATIONS */}
      {notifications.length > 0 && (
        <div className="ud-notif-list">
          {notifications.map((n) => (
            <div key={n.notif_id} className={`ud-notif ud-notif--${n.type}`}>
              <span className="ud-notif-icon">{n.type === "risk_spike" ? "⚠️" : "🔔"}</span>
              <span className="ud-notif-msg">{n.message}</span>
              <button
                className="ud-notif-dismiss"
                onClick={async () => {
                  await fetch("/api/notifications/read", {
                    method: "POST",
                    credentials: "include",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ ids: [n.notif_id] }),
                  });
                  setNotifications((prev) => prev.filter((x) => x.notif_id !== n.notif_id));
                }}
                title="Dismiss"
              >✕</button>
            </div>
          ))}
        </div>
      )}

      {/* ASSISTANT HERO CARD */}
      <div className="ud-card assistant-hero fade-in-up fade-delay-1">
        <div className="ud-card-header">
          <div className="ud-card-icon">
            <Eye size={22} />
          </div>
          <h2>Privacy Assistant</h2>
        </div>

        {assistant ? (
          <div className="assistant-hero-layout">
            <div className="assistant-hero-main">
              <p className="assistant-hero-kicker">Overview</p>
              <p className="assistant-hero-summary-line">
                {assistantSummaryLine}
              </p>
              <p className="ud-small">
                Last updated:{" "}
                {assistantLastUpdated
                  ? formatTimestamp(assistantLastUpdated)
                  : "—"}
              </p>
              {assistantTrendDirection && (
                <p className="ud-small">
                  Trend:{" "}
                  <span className="ud-meta-strong">
                    {assistantTrendDirection}{" "}
                    {assistantTrendDelta != null
                      ? `(${assistantTrendDelta})`
                      : ""}
                  </span>
                </p>
              )}
              <p className="ud-small">
                {assistantFlags24h} flag
                {assistantFlags24h === 1 ? "" : "s"} in the last 24h ·{" "}
                {assistantFlags7d} this week
              </p>
            </div>

            <div className="assistant-hero-meta">
              <div
                className={
                  "assistant-score-badge" +
                  (assistantLevel ? ` level-${assistantLevel}` : "")
                }
              >
                <span className="assistant-score-number">
                  {assistantScore ?? "—"}
                </span>
                <span className="assistant-score-label">Risk score</span>
                <span className="assistant-score-level">
                  {assistantLevelLabel}
                </span>
              </div>

              <div className="assistant-hero-metrics">
                <div className="assistant-metric">
                  <span className="assistant-metric-label">Flags (7d)</span>
                  <span className="assistant-metric-value">
                    {assistantFlags7d}
                  </span>
                </div>
                <div className="assistant-metric">
                  <span className="assistant-metric-label">Events (24h)</span>
                  <span className="assistant-metric-value">
                    {assistantEvents24h}
                  </span>
                </div>
                <div className="assistant-metric">
                  <span className="assistant-metric-label">Profiles</span>
                  <span className="assistant-metric-value">
                    {assistantProfiles}
                  </span>
                </div>
              </div>

              <button
                className="assistant-overview-btn"
                onClick={() => navigate("/assistant/overview")}
              >
                Open Privacy Overview →
              </button>
            </div>
          </div>
        ) : (
          <p className="ud-meta">{assistantError || "Loading assistant…"}</p>
        )}
      </div>

      {/* QUICK-ANALYZE FORM */}
      <form className="ud-quick-analyze fade-in-up fade-delay-2" onSubmit={handleQuickAnalyze}>
        <input
          className="ud-quick-input"
          type="text"
          placeholder="Quick analyze an app (e.g. TikTok, Instagram)…"
          value={quickApp}
          onChange={(e) => setQuickApp(e.target.value)}
          disabled={quickAnalyzing}
        />
        <button
          type="submit"
          className="ud-quick-btn"
          disabled={!quickApp.trim() || quickAnalyzing}
        >
          {quickAnalyzing ? "Analyzing…" : "Analyze"}
        </button>
      </form>

      {/* DASHBOARD GRID */}
      <div className="ud-grid">
        {/* PROFILES */}
        <button
          className="ud-card fade-in-up fade-delay-2"
          onClick={() => navigate("/settings")}
        >
          <div className="ud-card-header">
            <div className="ud-card-icon">
              <Shield size={22} />
            </div>
            <h2>Privacy profiles</h2>
          </div>

          <p className="ud-meta">
            {activeProfile ? (
              <>
                <span className="ud-meta-strong">
                  {activeProfile.mode || "custom"}
                </span>
                <span> · {settings.length} profiles</span>
              </>
            ) : (
              "No profiles yet"
            )}
          </p>

          {activeProfile && (
            <div className="ud-pill">
              <span className="ud-pill-label">Active</span>
              <span className="ud-pill-value">
                {activeProfile.profile_name || "Unnamed profile"}
              </span>
            </div>
          )}

          <p className="ud-body">
            Fine-tune what data AssIstant can see and how cautious it should be.
          </p>

          <span className="ud-card-link">Edit profiles</span>
        </button>

        {/* FLAGS */}
        <button
          className="ud-card fade-in-up fade-delay-3"
          onClick={() => navigate("/flags")}
        >
          <div className="ud-card-header">
            <div className="ud-card-icon">
              <Flag size={22} />
            </div>
            <h2>Privacy flags</h2>
          </div>

          <p className="ud-meta">
            {flags.length} {flags.length === 1 ? "flag" : "flags"}
          </p>

          <p className="ud-body">
            {flags.length
              ? `Latest from log #${flags[flags.length - 1].log_id ?? "?"}`
              : "No flags yet."}
          </p>

          <span className="ud-card-link">Review flags</span>
        </button>

        {/* LOGS */}
        <button
          className="ud-card fade-in-up fade-delay-4"
          onClick={() => navigate("/logs")}
        >
          <div className="ud-card-header">
            <div className="ud-card-icon">
              <ScrollText size={22} />
            </div>
            <h2>Activity logs</h2>
          </div>

          <p className="ud-meta">{logs.length} events</p>

          <ul className="ud-dot-list">
            {lastLogs.length > 0 ? (
              lastLogs.map((log) => (
                <li key={log.log_id}>
                  <span className="ud-dot" />
                  <span className="ud-dot-text">
                    <span className="ud-dot-label">{log.event_type}</span>
                    <span className="ud-dot-sub">
                      {formatTimestamp(log.timestamp)}
                    </span>
                  </span>
                </li>
              ))
            ) : (
              <li className="ud-small">No recent events recorded.</li>
            )}
          </ul>

          <span className="ud-card-link">View full history</span>
        </button>

        {/* APPS */}
        <button
          className="ud-card fade-in-up fade-delay-5"
          onClick={() => navigate("/apps")}
        >
          <div className="ud-card-header">
            <div className="ud-card-icon">
              <AppWindow size={22} />
            </div>
            <h2>Connected apps</h2>
          </div>

          <p className="ud-meta">See how each app uses your data.</p>
          <p className="ud-body">
            Review permissions and risk per app, then adjust or disconnect with
            a click.
          </p>

          <span className="ud-card-link">Open app list</span>
        </button>

        {/* RISK HISTORY */}
        <button
          className="ud-card fade-in-up fade-delay-6"
          onClick={() => navigate("/risk-history")}
        >
          <div className="ud-card-header">
            <div className="ud-card-icon">
              <Activity size={22} />
            </div>
            <h2>Risk history</h2>
          </div>

          <p className="ud-small">
            Latest score:&nbsp;
            <span className="ud-meta-strong">{assistantScore ?? "—"}</span>
          </p>

          {/* Sparkline: last 7 snapshots */}
          {snapshots.length > 1 && (() => {
            const pts = snapshots.slice(-7).map((s) => s.score ?? 0);
            const min = Math.min(...pts);
            const max = Math.max(...pts);
            const range = max - min || 1;
            const W = 120, H = 36, PAD = 3;
            const coords = pts.map((v, i) => {
              const x = PAD + (i / (pts.length - 1)) * (W - PAD * 2);
              const y = H - PAD - ((v - min) / range) * (H - PAD * 2);
              return `${x},${y}`;
            });
            const polyline = coords.join(" ");
            const lastScore = pts[pts.length - 1];
            const trend = pts.length > 1 ? lastScore - pts[pts.length - 2] : 0;
            return (
              <div className="ud-sparkline-wrap">
                <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="ud-sparkline">
                  <polyline
                    points={polyline}
                    fill="none"
                    stroke={lastScore >= 75 ? "#ff5c7a" : lastScore >= 50 ? "#ffa24c" : "#ff6600"}
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <circle
                    cx={coords[coords.length - 1].split(",")[0]}
                    cy={coords[coords.length - 1].split(",")[1]}
                    r="3"
                    fill={lastScore >= 75 ? "#ff5c7a" : lastScore >= 50 ? "#ffa24c" : "#ff6600"}
                  />
                </svg>
                <span className={`ud-sparkline-trend ${trend > 0 ? "trend-up" : trend < 0 ? "trend-down" : ""}`}>
                  {trend > 0 ? `▲ +${trend}` : trend < 0 ? `▼ ${trend}` : "→ stable"}
                </span>
              </div>
            );
          })()}

          <p className="ud-body">
            Track how your privacy risk moves over time as you change settings
            and use apps.
          </p>

          <span className="ud-card-link">View score history</span>
        </button>

        {/* 30-DAY RISK TREND CHART */}
        {snapshots.length > 1 && (() => {
          const pts = snapshots.slice(-30).map((s, i) => ({
            day: i + 1,
            score: s.score ?? 0,
            label: s.timestamp ? new Date(s.timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : `#${i+1}`,
          }));
          return (
            <div className="ud-card ud-card--wide fade-in-up fade-delay-6">
              <div className="ud-card-header">
                <div className="ud-card-icon"><TrendingUp size={22} /></div>
                <h2>30-day risk trend</h2>
              </div>
              <ResponsiveContainer width="100%" height={120}>
                <LineChart data={pts} margin={{ top: 4, right: 8, left: -24, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" />
                  <XAxis dataKey="label" tick={{ fontSize: 10, fill: "rgba(255,255,255,0.35)" }} interval="preserveStartEnd" />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 10, fill: "rgba(255,255,255,0.35)" }} />
                  <Tooltip
                    contentStyle={{ background: "rgba(15,23,42,0.95)", border: "1px solid rgba(255,102,0,0.25)", borderRadius: 8, fontSize: 12 }}
                    itemStyle={{ color: "#ff6600" }}
                    labelStyle={{ color: "rgba(255,255,255,0.6)" }}
                  />
                  <Line type="monotone" dataKey="score" stroke="#ff6600" strokeWidth={2} dot={false} activeDot={{ r: 4, fill: "#ff6600" }} />
                </LineChart>
              </ResponsiveContainer>
              <span className="ud-card-link" onClick={() => navigate("/risk-history")}>Full history →</span>
            </div>
          );
        })()}

        {/* SNAPSHOTS */}
        <button
          className="ud-card fade-in-up fade-delay-6"
          onClick={() => navigate("/risk-history")}
        >
          <div className="ud-card-header">
            <div className="ud-card-icon">
              <Image size={22} />
            </div>
            <h2>Snapshots</h2>
          </div>

          <p className="ud-meta">{snapshots.length} saved</p>

          <p className="ud-small">
            Most recent:&nbsp;
            {latestSnapshot
              ? formatTimestamp(latestSnapshot.timestamp)
              : "No snapshots yet"}
          </p>

          <p className="ud-body">
            Capture moments in time so you can compare risk and settings between
            experiments.
          </p>

          <span className="ud-card-link">Open snapshots</span>
        </button>

        {/* EXTENSION MONITOR */}
        <button
          className="ud-card fade-in-up fade-delay-6"
          onClick={() => navigate("/settings")}
        >
          <div className="ud-card-header">
            <div className="ud-card-icon">
              <Wifi size={22} />
            </div>
            <h2>Browser extension</h2>
          </div>

          {extStats ? (
            <>
              <div className="ext-stats-row">
                <div className="ext-stat">
                  <span className="ext-stat-num">{extStats.visits_today}</span>
                  <span className="ext-stat-label">Pages today</span>
                </div>
                <div className="ext-stat">
                  <span className="ext-stat-num">{extStats.unique_trackers_today}</span>
                  <span className="ext-stat-label">Trackers</span>
                </div>
                <div className="ext-stat">
                  <span className={`ext-stat-num ${extStats.high_risk_flags_today > 0 ? "ext-stat-danger" : ""}`}>
                    {extStats.high_risk_flags_today}
                  </span>
                  <span className="ext-stat-label">High-risk</span>
                </div>
              </div>

              {extStats.category_counts && Object.keys(extStats.category_counts).length > 0 && (
                <TrackerDonut counts={extStats.category_counts} />
              )}

              {extStats.last_domain && (
                <p className="ud-small" style={{ marginTop: 6 }}>
                  Last: <span className="ud-meta-strong">{extStats.last_domain}</span>
                </p>
              )}
              <div className={`ext-status-pill ${extStats.connected ? "ext-connected" : "ext-idle"}`}>
                {extStats.connected ? "Active today" : "No data today"}
              </div>
            </>
          ) : (
            <p className="ud-body">
              Install the extension to start seeing real-time tracker data here.
            </p>
          )}

          <span className="ud-card-link">Configure extension</span>
        </button>

        {/* TOP DOMAINS */}
        <button
          className="ud-card fade-in-up fade-delay-6"
          onClick={() => navigate("/timeline?filter=web")}
        >
          <div className="ud-card-header">
            <div className="ud-card-icon"><TrendingUp size={22} /></div>
            <h2>Top domains (7d)</h2>
          </div>
          {topDomains && topDomains.length > 0 ? (
            <ol className="top-domains-list">
              {topDomains.map((d, i) => (
                <li key={d.domain} className="top-domain-row">
                  <span className="top-domain-rank">{i + 1}</span>
                  <span className="top-domain-name">{d.domain}</span>
                  <span className="top-domain-visits">{d.visits}x</span>
                  {d.high_risk > 0 && (
                    <span className="top-domain-flag">⚠</span>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p className="ud-body">No web activity yet — install the extension to start tracking.</p>
          )}
          <span className="ud-card-link">View Web timeline</span>
        </button>

        {/* TRACKER LIBRARY SHORTCUT */}
        <button
          className="ud-card fade-in-up fade-delay-6"
          onClick={() => navigate("/trackers")}
        >
          <div className="ud-card-header">
            <div className="ud-card-icon"><BookOpen size={22} /></div>
            <h2>Tracker library</h2>
          </div>
          <p className="ud-body">
            Browse all {100}+ known trackers, see which ones you've encountered, and understand their risk.
          </p>
          <span className="ud-card-link">Open tracker library</span>
        </button>

        {/* ASSISTANT BEHAVIOR */}
        <button
          className="ud-card ud-card--wide fade-in-up fade-delay-6"
          onClick={() => navigate("/settings")}
        >
          <div className="ud-card-header">
            <div className="ud-card-icon">
              <Sparkles size={22} />
            </div>
            <h2>Assistant behavior</h2>
          </div>

          <p className="ud-meta">
            Mode:&nbsp;
            <span className="ud-meta-strong">
              {activeProfile?.mode || "custom"}
            </span>
          </p>

          <ul className="ud-bullet-list">
            <li>
              {flags.length} open flag{flags.length === 1 ? "" : "s"} watching
              for risky patterns.
            </li>
            <li>
              {settings.length} profile
              {settings.length === 1 ? "" : "s"} — consider cleaning up unused
              ones.
            </li>
          </ul>

          <span className="ud-card-link">Adjust assistant behavior</span>
        </button>
      </div>

      {/* FLOATING BUBBLE NOW ALWAYS MATCHES ASSISTANT */}
      <RiskScoreBubble score={assistantScore} />
    </div>
  );
}
