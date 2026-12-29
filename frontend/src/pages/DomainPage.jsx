import usePageTitle from "../hooks/usePageTitle.js";
// src/pages/DomainPage.jsx
// Per-domain risk profile — linked from Timeline ?domain= and extension popup

import { useEffect, useState } from "react";
import { useParams, useSearchParams, useNavigate } from "react-router-dom";
import { ArrowLeft, Shield, Flag, Eye, Wifi, TrendingUp } from "lucide-react";
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";
import { apiGet } from "../api/client";
import Loading from "../components/Loading";
import "./DomainPage.css";

const CAT_COLORS = {
  fingerprinting: "#c084fc",
  session_replay: "#ffa24c",
  advertising:    "#ff5c7a",
  social:         "#34d399",
  analytics:      "#60a5fa",
  other:          "#64748b",
};

function formatTs(ts) {
  if (!ts) return "—";
  const s = typeof ts === "string" ? ts : String(ts);
  const d = new Date(s.includes("T") ? s : s.replace(" ", "T") + "Z");
  if (isNaN(d.getTime())) return s.slice(0, 16).replace("T", " ");
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export default function DomainPage() {
  usePageTitle("Domain Profile");
  const { domain: paramDomain } = useParams();
  const [searchParams] = useSearchParams();
  const domain = paramDomain || searchParams.get("domain") || "";
  const navigate = useNavigate();

  const [data, setData] = useState(null);
  const [dailyStats, setDailyStats] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!domain) return;
    apiGet(`/api/extension/domain-stats/${encodeURIComponent(domain)}`)
      .then(setData)
      .catch(() => setError("Could not load domain data."));
    apiGet(`/api/extension/domain-daily-stats/${encodeURIComponent(domain)}`)
      .then(setDailyStats)
      .catch(() => {});
  }, [domain]);

  if (!domain) return (
    <div className="domain-page user-page">
      <p className="user-page-error">No domain specified.</p>
    </div>
  );

  if (!data) return error ? (
    <div className="domain-page user-page">
      <p className="user-page-error">{error}</p>
    </div>
  ) : <Loading />;

  const allCats = data.all_categories || {};
  const totalCatCount = Object.values(allCats).reduce((s, v) => s + v, 0);
  const CIRC = 2 * Math.PI * 28;
  let arcOffset = 0;
  const arcs = Object.entries(allCats).map(([cat, cnt]) => {
    const pct = cnt / Math.max(totalCatCount, 1);
    const arc = { cat, cnt, dash: pct * CIRC, gap: CIRC - pct * CIRC, offset: arcOffset, color: CAT_COLORS[cat] || CAT_COLORS.other };
    arcOffset += arc.dash;
    return arc;
  });

  const riskLevel = data.flag_count > 3 ? "high" : data.flag_count > 0 ? "medium" : "low";

  return (
    <div className="domain-page user-page">
      <header className="user-page-header">
        <button className="domain-back-btn" onClick={() => navigate(-1)} aria-label="Go back">
          <ArrowLeft size={16} /> Back
        </button>
        <h1 className="user-page-title domain-title">
          <Wifi size={20} className="domain-title-icon" />
          {domain}
        </h1>
        <p className="user-page-subtitle">Per-domain privacy profile from your browsing history</p>
      </header>

      {/* Stats row */}
      <div className="domain-stats-row">
        <div className={`domain-stat-card risk-${riskLevel}`}>
          <span className="domain-stat-num">{data.visit_count}</span>
          <span className="domain-stat-label">Total visits</span>
        </div>
        <div className={`domain-stat-card ${data.flag_count > 0 ? "risk-high" : "risk-low"}`}>
          <span className="domain-stat-num">{data.flag_count}</span>
          <span className="domain-stat-label">Flags raised</span>
        </div>
        <div className="domain-stat-card">
          <span className="domain-stat-num">{data.all_trackers?.length || 0}</span>
          <span className="domain-stat-label">Unique trackers</span>
        </div>
        <div className={`domain-stat-card risk-${riskLevel}`}>
          <span className={`domain-risk-badge ${riskLevel}`}>{riskLevel}</span>
          <span className="domain-stat-label">Overall risk</span>
        </div>
      </div>

      <div className="domain-grid">
        {/* Category breakdown */}
        {arcs.length > 0 && (
          <section className="domain-card">
            <h2 className="domain-card-title">
              <Eye size={15} /> Tracker categories
            </h2>
            <div className="domain-donut-wrap">
              <svg width="68" height="68" viewBox="0 0 68 68">
                <circle cx="34" cy="34" r="28" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="10" />
                {arcs.map((a) => (
                  <circle
                    key={a.cat} cx="34" cy="34" r="28" fill="none"
                    stroke={a.color} strokeWidth="10"
                    strokeDasharray={`${a.dash} ${a.gap}`}
                    strokeDashoffset={-a.offset}
                    style={{ transform: "rotate(-90deg)", transformOrigin: "34px 34px" }}
                  />
                ))}
              </svg>
              <div className="domain-donut-legend">
                {arcs.map((a) => (
                  <span key={a.cat} className="domain-legend-item">
                    <span className="domain-legend-dot" style={{ background: a.color }} />
                    <span className="domain-legend-label">{a.cat.replace("_", " ")}</span>
                    <span className="domain-legend-count">{a.cnt}</span>
                  </span>
                ))}
              </div>
            </div>
          </section>
        )}

        {/* All trackers seen */}
        {data.all_trackers?.length > 0 && (
          <section className="domain-card">
            <h2 className="domain-card-title">
              <Shield size={15} /> Trackers seen
            </h2>
            <ul className="domain-tracker-list">
              {data.all_trackers.map((t) => (
                <li key={t} className="domain-tracker-item">{t}</li>
              ))}
            </ul>
          </section>
        )}

        {/* Flags */}
        {data.flags?.length > 0 && (
          <section className="domain-card domain-card--wide">
            <h2 className="domain-card-title">
              <Flag size={15} /> Privacy flags
            </h2>
            <div className="domain-flags-list">
              {data.flags.map((f, i) => (
                <div key={i} className={`domain-flag-item sev-${f.severity === 3 ? "high" : f.severity === 2 ? "medium" : "low"}`}>
                  <span className="domain-flag-type">{f.type?.replace(/_/g, " ")}</span>
                  <span className="domain-flag-ts">{formatTs(f.timestamp)}</span>
                  {f.description && <p className="domain-flag-desc">{f.description}</p>}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Daily visits sparkline — T5 */}
        {dailyStats && dailyStats.some((d) => d.visits > 0) && (
          <section className="domain-card domain-card--wide">
            <h2 className="domain-card-title">
              <TrendingUp size={15} /> Visits (last 30 days)
            </h2>
            <div style={{ height: 140, marginTop: 12 }}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={dailyStats} margin={{ top: 4, right: 4, left: -28, bottom: 0 }}>
                  <defs>
                    <linearGradient id="dVisitsGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#ff6600" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#ff6600" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="date" tick={{ fontSize: 10, fill: "#64748b" }} tickFormatter={(v) => v.slice(5)} interval={6} />
                  <YAxis tick={{ fontSize: 10, fill: "#64748b" }} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{ background: "rgba(15,23,42,0.95)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 12 }}
                    labelStyle={{ color: "#94a3b8" }}
                    formatter={(v) => [v, "visits"]}
                  />
                  <Area type="monotone" dataKey="visits" stroke="#ff6600" fill="url(#dVisitsGrad)" strokeWidth={2} dot={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </section>
        )}

        {/* Visit timeline */}
        <section className="domain-card domain-card--wide">
          <h2 className="domain-card-title">
            <Wifi size={15} /> Visit history
          </h2>
          {data.timeline?.length > 0 ? (
            <div className="domain-timeline">
              {data.timeline.map((v, i) => (
                <div key={i} className="domain-visit-row">
                  <span className="domain-visit-ts">{formatTs(v.timestamp)}</span>
                  <span className="domain-visit-trackers">
                    {v.trackers?.length > 0
                      ? `${v.trackers.length} tracker${v.trackers.length !== 1 ? "s" : ""}: ${v.trackers.slice(0, 3).join(", ")}${v.trackers.length > 3 ? "…" : ""}`
                      : "No trackers"}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="domain-empty">No visits recorded for this domain.</p>
          )}
        </section>
      </div>
    </div>
  );
}
