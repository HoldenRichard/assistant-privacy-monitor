import usePageTitle from "../hooks/usePageTitle.js";
import logger from "../utils/logger.js";
// src/pages/AdminDashboard.jsx
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiGet } from "../api/client";
import {
  AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from "recharts";

import {
  Users,
  AppWindow,
  Flag,
  FileText,
  LineChart,
  Settings,
  Radio,
  Database,
  FileSearch,
} from "lucide-react";

import "../admin/admin-dashboard.css";
import "../admin/admin-card.css";
import "../admin/admin-page.css";

export default function AdminDashboard() {
  usePageTitle("Admin Dashboard");
  const [stats, setStats] = useState(null);
  const [snapshots, setSnapshots] = useState(0);
  const [tokenUsage, setTokenUsage] = useState([]);
  const [extStats, setExtStats] = useState(null);
  const [dailyChart, setDailyChart] = useState([]);
  const [recentActivity, setRecentActivity] = useState([]);
  const [error, setError] = useState(null);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    async function load() {
      try {
        const s = await apiGet("/api/admin/stats");
        setStats(s);

        const snaps = await apiGet("/api/snapshots");
        setSnapshots(snaps.length);

        const tokens = await apiGet("/api/admin/token-usage");
        setTokenUsage(Array.isArray(tokens) ? tokens : []);

        try {
          const ext = await apiGet("/api/admin/extension-stats");
          setExtStats(ext);
        } catch (e) { logger.error("Extension stats load failed:", e); }
        try {
          const chart = await apiGet("/api/admin/extension-daily-stats");
          setDailyChart(Array.isArray(chart) ? chart : []);
        } catch (e) { logger.error("Extension daily chart load failed:", e); }
        try {
          const activity = await apiGet("/api/admin/recent-activity");
          setRecentActivity(Array.isArray(activity) ? activity : []);
        } catch (e) { logger.error("Recent activity load failed:", e); }
      } catch (err) {
        logger.error("Admin Dashboard Error:", err);
        setError(err.message);
      }
    }
    load();
  }, [retryCount]);

  if (error)
    return (
      <div className="admin-dashboard">
        <p className="admin-tag admin-tag--danger" style={{ display: "block", borderRadius: 12, padding: "12px 16px" }}>
          Error: {error}{" "}
          <button
            style={{ marginLeft: 12, fontSize: "0.8rem", padding: "3px 10px", borderRadius: 6, border: "1px solid rgba(255,255,255,0.2)", background: "transparent", color: "inherit", cursor: "pointer" }}
            onClick={() => { setError(null); setStats(null); setRetryCount((c) => c + 1); }}
          >Retry</button>
        </p>
      </div>
    );

  if (!stats)
    return (
      <div className="admin-dashboard">
        <p className="admin-text-muted">Loading admin statistics…</p>
      </div>
    );

  // ---------- SUMMARY METRICS ----------
  const userCount = stats.user_count ?? stats.total_users ?? 0;
  const appCount = stats.app_count ?? stats.total_apps ?? 0;
  const flagCount = stats.flag_count ?? stats.total_flags ?? 0;
  const logCount = stats.log_count ?? stats.total_logs ?? 0;
  const chatCount = stats.total_chats ?? 0;
  const userAppsCount = stats.total_user_apps ?? 0;
  const newUsers7d = Array.isArray(stats.new_users_7d) ? stats.new_users_7d : [];

  // ---------- TOKEN USAGE SUMMARY ----------
  const totalInputTokens  = tokenUsage.reduce((s, r) => s + (r.input_tokens || 0), 0);
  const totalOutputTokens = tokenUsage.reduce((s, r) => s + (r.output_tokens || 0), 0);
  const totalTokens       = totalInputTokens + totalOutputTokens;

  // Group by date for daily chart
  const tokenByDate = {};
  for (const r of tokenUsage) {
    if (!tokenByDate[r.date]) tokenByDate[r.date] = 0;
    tokenByDate[r.date] += (r.total_tokens || r.input_tokens + r.output_tokens || 0);
  }
  const tokenDailyChart = Object.entries(tokenByDate)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, tokens]) => ({ date, tokens }));

  // Group by user for per-user table
  const tokenByUser = {};
  for (const r of tokenUsage) {
    if (!tokenByUser[r.username]) tokenByUser[r.username] = { input: 0, output: 0 };
    tokenByUser[r.username].input  += r.input_tokens  || 0;
    tokenByUser[r.username].output += r.output_tokens || 0;
  }
  const tokenRows = Object.entries(tokenByUser)
    .map(([username, t]) => ({ username, input: t.input, output: t.output, total: t.input + t.output }))
    .sort((a, b) => b.total - a.total);

  return (
    <section className="admin-dashboard">
      <header className="admin-dashboard-header">
        <h1>Admin Control Center</h1>
        <p>System-wide overview and management tools for AssIstant.</p>
      </header>

      {/* =============================== */}
      {/*        TOP SUMMARY CARDS        */}
      {/* =============================== */}
      <div className="admin-summary-row">

        <a href="/admin/users" className="admin-summary-card">
          <Users size={32} className="admin-summary-icon" />
          <div className="admin-summary-label">Users</div>
          <div className="admin-summary-value">{userCount}</div>
        </a>

        <a href="/admin/apps" className="admin-summary-card">
          <AppWindow size={32} className="admin-summary-icon" />
          <div className="admin-summary-label">Apps</div>
          <div className="admin-summary-value">{appCount}</div>
        </a>

        <a href="/admin/flags" className="admin-summary-card">
          <Flag size={32} className="admin-summary-icon" />
          <div className="admin-summary-label">Flags</div>
          <div className="admin-summary-value">{flagCount}</div>
        </a>

        <a href="/admin/logs" className="admin-summary-card">
          <FileText size={32} className="admin-summary-icon" />
          <div className="admin-summary-label">Logs</div>
          <div className="admin-summary-value">{logCount}</div>
        </a>

        <a href="/admin/snapshots" className="admin-summary-card">
          <LineChart size={32} className="admin-summary-icon" />
          <div className="admin-summary-label">Risk Snapshots</div>
          <div className="admin-summary-value">{snapshots}</div>
        </a>

        <div className="admin-summary-card">
          <Settings size={32} className="admin-summary-icon" />
          <div className="admin-summary-label">Chat Messages</div>
          <div className="admin-summary-value">{chatCount.toLocaleString()}</div>
        </div>

        <div className="admin-summary-card">
          <AppWindow size={32} className="admin-summary-icon" />
          <div className="admin-summary-label">User–App Links</div>
          <div className="admin-summary-value">{userAppsCount.toLocaleString()}</div>
        </div>

      </div>

      {/* 7-day new users sparkline */}
      {newUsers7d.length > 0 && (
        <div className="admin-card" style={{ marginBottom: 24 }}>
          <h3 style={{ marginBottom: 12, fontSize: "0.9rem", opacity: 0.7 }}>New users — last 7 days</h3>
          <ResponsiveContainer width="100%" height={80}>
            <AreaChart data={newUsers7d} margin={{ top: 4, right: 8, left: -28, bottom: 0 }}>
              <XAxis dataKey="day" tick={{ fontSize: 10, fill: "rgba(255,255,255,0.35)" }} />
              <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: "rgba(255,255,255,0.35)" }} />
              <Tooltip contentStyle={{ background: "rgba(15,23,42,0.95)", border: "1px solid rgba(255,102,0,0.3)", borderRadius: 8, fontSize: 12 }} />
              <Area type="monotone" dataKey="count" stroke="#ff6600" fill="rgba(255,102,0,0.15)" strokeWidth={2} dot={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* =============================== */}
      {/* LOWER NAV GRID (unchanged)      */}
      {/* =============================== */}
      <div className="nav-grid">
        <a href="/admin/users" className="nav-card">
          <Users className="nav-card-icon" size={26} />
          <h3 className="nav-card-title">Users</h3>
          <p className="nav-card-desc">View all users and open their dashboards.</p>
        </a>

        <a href="/admin/apps" className="nav-card">
          <AppWindow className="nav-card-icon" size={26} />
          <h3 className="nav-card-title">Apps</h3>
          <p className="nav-card-desc">Inspect app usage, categories, and related logs.</p>
        </a>

        <a href="/admin/flags" className="nav-card">
          <Flag className="nav-card-icon" size={26} />
          <h3 className="nav-card-title">Privacy Flags</h3>
          <p className="nav-card-desc">Analyze all flagged activity across the system.</p>
        </a>

        <a href="/admin/logs" className="nav-card">
          <FileText className="nav-card-icon" size={26} />
          <h3 className="nav-card-title">Logs</h3>
          <p className="nav-card-desc">
            Review all system activity and interactions.
          </p>
        </a>

        <a href="/admin/snapshots" className="nav-card">
          <LineChart className="nav-card-icon" size={26} />
          <h3 className="nav-card-title">Risk Snapshots</h3>
          <p className="nav-card-desc">Track global risk score and changes over time.</p>
        </a>

        <a href="/admin/settings" className="nav-card">
          <Settings className="nav-card-icon" size={26} />
          <h3 className="nav-card-title">Settings Profiles</h3>
          <p className="nav-card-desc">
            Manage privacy presets and system-wide configurations.
          </p>
        </a>

        <Link to="/admin/extension-stream" className="nav-card">
          <Radio className="nav-card-icon" size={26} />
          <h3 className="nav-card-title">Live Extension Stream</h3>
          <p className="nav-card-desc">Real-time page visit events from all extension users.</p>
        </Link>

        <Link to="/admin/custom-trackers" className="nav-card">
          <Database className="nav-card-icon" size={26} />
          <h3 className="nav-card-title">Custom Trackers</h3>
          <p className="nav-card-desc">Add tracker domains beyond the built-in list.</p>
        </Link>

        <Link to="/admin/impersonation-log" className="nav-card">
          <FileSearch className="nav-card-icon" size={26} />
          <h3 className="nav-card-title">Impersonation Log</h3>
          <p className="nav-card-desc">Audit trail of all admin account access events.</p>
        </Link>
      </div>

      {/* =============================== */}
      {/*       API USAGE (30 days)       */}
      {/* =============================== */}
      <section style={{ marginTop: 36 }}>
        <h2 style={{ fontSize: "1.1rem", fontWeight: 700, marginBottom: 12, color: "var(--text-primary)" }}>
          AI Token Usage — last 30 days
        </h2>
        {totalTokens === 0 ? (
          <p style={{ color: "var(--text-muted)", fontSize: "0.875rem" }}>
            No chat usage recorded yet.
          </p>
        ) : (
          <>
            <div style={{ display: "flex", gap: 20, marginBottom: 16, flexWrap: "wrap" }}>
              {[
                { label: "Total tokens", value: totalTokens.toLocaleString() },
                { label: "Input tokens", value: totalInputTokens.toLocaleString() },
                { label: "Output tokens", value: totalOutputTokens.toLocaleString() },
              ].map(({ label, value }) => (
                <div key={label} style={{ background: "rgba(255,102,0,0.08)", borderRadius: 12, padding: "12px 20px", minWidth: 140, border: "1px solid rgba(255,102,0,0.18)" }}>
                  <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.06em" }}>{label}</div>
                  <div style={{ fontSize: "1.4rem", fontWeight: 700, color: "var(--accent)" }}>{value}</div>
                </div>
              ))}
            </div>
            {tokenDailyChart.length > 1 && (
              <div style={{ marginBottom: 20 }}>
                <p style={{ fontSize: "0.78rem", color: "var(--text-muted)", marginBottom: 8 }}>Daily token usage</p>
                <ResponsiveContainer width="100%" height={110}>
                  <BarChart data={tokenDailyChart} margin={{ top: 2, right: 4, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.08)" />
                    <XAxis dataKey="date" tick={{ fontSize: 9, fill: "#94a3b8" }} tickFormatter={(v) => v.slice(5)} interval={Math.floor(tokenDailyChart.length / 6)} />
                    <YAxis tick={{ fontSize: 9, fill: "#94a3b8" }} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{ background: "rgba(15,23,42,0.95)", border: "1px solid rgba(255,102,0,0.2)", borderRadius: 8, fontSize: "0.78rem" }}
                      formatter={(v) => [v.toLocaleString(), "tokens"]}
                    />
                    <Bar dataKey="tokens" fill="#ff6600" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid rgba(148,163,184,0.15)" }}>
                  {["User", "Input", "Output", "Total"].map((h) => (
                    <th key={h} style={{ textAlign: "left", padding: "6px 12px", color: "var(--text-muted)", fontWeight: 600 }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tokenRows.map((r) => (
                  <tr key={r.username} style={{ borderBottom: "1px solid rgba(148,163,184,0.08)" }}>
                    <td style={{ padding: "6px 12px", fontWeight: 500 }}>{r.username}</td>
                    <td style={{ padding: "6px 12px", color: "var(--text-muted)" }}>{r.input.toLocaleString()}</td>
                    <td style={{ padding: "6px 12px", color: "var(--text-muted)" }}>{r.output.toLocaleString()}</td>
                    <td style={{ padding: "6px 12px", fontWeight: 600, color: "var(--accent)" }}>{r.total.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      {/* =============================== */}
      {/*     EXTENSION STATS (TODAY)     */}
      {/* =============================== */}
      {extStats && (
        <section style={{ marginTop: 36 }}>
          <h2 style={{ fontSize: "1.1rem", fontWeight: 700, marginBottom: 12, color: "var(--text-primary)" }}>
            Browser Extension — Network Activity
          </h2>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginBottom: 20 }}>
            {[
              { label: "Page visits today", value: extStats.visits_today },
              { label: "Page visits (7d)", value: extStats.visits_week },
              { label: "Active users today", value: extStats.active_users_today },
              { label: "High-risk flags today", value: extStats.high_risk_flags_today },
            ].map(({ label, value }) => (
              <div key={label} style={{ background: "rgba(255,102,0,0.08)", borderRadius: 12, padding: "12px 20px", minWidth: 140, border: "1px solid rgba(255,102,0,0.18)" }}>
                <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.06em" }}>{label}</div>
                <div style={{ fontSize: "1.4rem", fontWeight: 700, color: "var(--accent)" }}>{value ?? 0}</div>
              </div>
            ))}
          </div>
          {dailyChart.length > 0 && (
            <div style={{ marginBottom: 20 }}>
              <h3 style={{ fontSize: "0.85rem", color: "var(--text-muted)", marginBottom: 10, fontWeight: 600 }}>
                Page visits — last 30 days
              </h3>
              <ResponsiveContainer width="100%" height={140}>
                <AreaChart data={dailyChart} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="visitGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#ff6600" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#ff6600" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                  <XAxis
                    dataKey="day"
                    tick={{ fontSize: 9, fill: "#94a3b8" }}
                    tickFormatter={(v) => v.slice(5)}
                    interval={4}
                  />
                  <YAxis tick={{ fontSize: 9, fill: "#94a3b8" }} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{ background: "rgba(15,23,42,0.95)", border: "1px solid rgba(255,102,0,0.2)", borderRadius: 8, fontSize: "0.78rem" }}
                    labelStyle={{ color: "#e2e8f0" }}
                    itemStyle={{ color: "#ff6600" }}
                  />
                  <Area type="monotone" dataKey="visits" stroke="#ff6600" strokeWidth={2} fill="url(#visitGrad)" dot={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
          {extStats.top_domains_today?.length > 0 && (
            <>
              <h3 style={{ fontSize: "0.85rem", color: "var(--text-muted)", marginBottom: 8, fontWeight: 600 }}>Top domains today (network-wide)</h3>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem", maxWidth: 480 }}>
                <thead>
                  <tr style={{ borderBottom: "1px solid rgba(148,163,184,0.15)" }}>
                    {["Domain", "Visits"].map((h) => (
                      <th key={h} style={{ textAlign: "left", padding: "6px 12px", color: "var(--text-muted)", fontWeight: 600 }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {extStats.top_domains_today.map((d) => (
                    <tr key={d.domain} style={{ borderBottom: "1px solid rgba(148,163,184,0.08)" }}>
                      <td style={{ padding: "6px 12px", fontFamily: "monospace", fontSize: "0.82rem" }}>{d.domain}</td>
                      <td style={{ padding: "6px 12px", fontWeight: 600, color: "var(--accent)" }}>{d.visits}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </section>
      )}
      {/* =============================== */}
      {/*       RECENT ACTIVITY FEED      */}
      {/* =============================== */}
      {recentActivity.length > 0 && (
        <section style={{ marginTop: 36 }}>
          <h2 style={{ fontSize: "1.1rem", fontWeight: 700, marginBottom: 12, color: "var(--text-primary)" }}>
            Recent Activity
          </h2>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {recentActivity.map((item) => (
              <div
                key={item.log_id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 12,
                  padding: "9px 14px",
                  background: "var(--card-bg)",
                  border: "1px solid var(--card-border)",
                  borderRadius: 10,
                  fontSize: "0.82rem",
                }}
              >
                <span style={{ fontWeight: 600, color: "var(--accent)", minWidth: 80 }}>
                  {item.username || `user:${item.user_id}`}
                </span>
                <span style={{ color: "var(--text-secondary)", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {item.event_type}
                  {item.details ? ` — ${String(item.details).slice(0, 80)}` : ""}
                </span>
                <span style={{ color: "var(--text-muted)", fontSize: "0.75rem", flexShrink: 0 }}>
                  {item.timestamp ? new Date(item.timestamp).toLocaleString() : "—"}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </section>
  );
}
