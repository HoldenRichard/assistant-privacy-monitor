import usePageTitle from "../hooks/usePageTitle.js";
import logger from "../utils/logger.js";
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { ArrowUpRight, ArrowDownRight, Minus, Download } from "lucide-react";
import { apiGet, apiPost } from "../api/client";
import {
  RadarChart,
  Radar,
  PolarGrid,
  PolarAngleAxis,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
} from "recharts";
import { getSummary } from "../api/summary.js";
import "./AssistantOverview.css";

export default function AssistantOverview() {
  usePageTitle("Assistant Overview");
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [acceptedRecs, setAcceptedRecs] = useState(new Set());

  const navigate = useNavigate();

  useEffect(() => {
    async function load() {
      try {
        const data = await getSummary();
        setSummary(data);

        // Load already-accepted recs (non-fatal)
        apiGet("/api/recommendations/dismissed")
          .then((dData) => {
            const accepted = new Set(
              dData.filter((r) => r.status === "accepted").map((r) => r.rec_id)
            );
            setAcceptedRecs(accepted);
          })
          .catch(() => {});
      } catch (e) {
        logger.error(e);
        setErr(e.message);
      } finally {
        setLoading(false);
      }
    }

    load();
  }, []);

  if (loading) {
    return (
      <div className="assistant-overview">
        <h1 className="page-title">Privacy Risk Overview</h1>
        <p style={{ color: "var(--text-muted)", fontSize: "0.85rem", marginBottom: "1rem" }}>
          Analyzing your data — this may take up to 30 seconds on first load…
        </p>
        <div className="ao-skeleton-card" />
        <div className="ao-skeleton-card" />
        <div className="ao-skeleton-card" />
      </div>
    );
  }

  if (err) {
    return (
      <div className="assistant-overview">
        <h1 className="page-title">Privacy Risk Overview</h1>
        <div className="ao-error-card">{err}</div>
      </div>
    );
  }

  if (!summary) {
    return (
      <div className="assistant-overview">
        <h1 className="page-title">Privacy Risk Overview</h1>
        <div className="ao-error-card">No summary data available.</div>
      </div>
    );
  }

  // --------- Safe extraction + defaults ---------
  const rawRisk = summary?.risk || {};
  const hasRealRisk = typeof rawRisk.score === "number";

  const riskScore = hasRealRisk ? rawRisk.score : null;
  const riskScoreDisplay = hasRealRisk ? rawRisk.score : "—";

  // Derive level if backend didn't fill it
  const deriveLevelFromScore = (score) => {
    if (typeof score !== "number") return "unknown";
    if (score <= 33) return "low";
    if (score <= 66) return "medium";
    return "high";
  };

  const level = hasRealRisk
    ? rawRisk.level || deriveLevelFromScore(riskScore)
    : "unknown";

  let levelClass = "unknown";
  if (hasRealRisk) {
    if (riskScore <= 33) levelClass = "low";
    else if (riskScore <= 66) levelClass = "medium";
    else levelClass = "high";
  }

  const levelLabel = hasRealRisk
    ? `${level}`.toUpperCase()
    : "Not enough data yet";

  const riskBarWidth = hasRealRisk
    ? `${Math.max(0, Math.min(100, riskScore))}%`
    : "0%";

  const trendDirection = rawRisk?.trend?.direction || null;
  const trendDelta =
    typeof rawRisk?.trend?.delta === "number"
      ? rawRisk.trend.delta
      : null;

  const activity = summary?.activity || { logs_last_24h: 0 };
  const top_concerns = summary?.top_concerns || [];
  const flag_summary =
    summary?.flag_summary || {
      total_flags: 0,
      total_flags_24h: 0,
      highest_severity: "none",
      by_type: {},
    };
  const profile_analysis =
    summary?.profile_analysis || {
      active_profile: null,
      issues: [],
      other_profiles: [],
    };
  const recommendations = summary?.recommendations || [];
  const narrative = summary?.narrative || { long: "", short: "" };
  const riskDimensions = summary?.risk_dimensions || [];

  const formatTimestamp = (ts) => {
    if (!ts) return "—";
    if (typeof ts === "string") {
      if (ts.includes(" ")) return ts;
      return ts.replace("T", " ").split(".")[0];
    }
    return String(ts);
  };

  const lastUpdated =
    summary?.last_updated ||
    rawRisk?.computed_at ||
    rawRisk?.timestamp ||
    null;

  // --------- Risk history → sparkline (mini chart) ---------
  // We try risk_history first; if not present, we can later wire snapshots here.
  const rawHistory = Array.isArray(summary.risk_history)
    ? summary.risk_history
    : [];

  const { sparklinePath, sparklineCount } = (() => {
    if (!rawHistory || rawHistory.length < 2) {
      return { sparklinePath: null, sparklineCount: 0 };
    }

    const scores = rawHistory
      .map((p) => {
        if (typeof p === "number") return p;
        if (p && typeof p.score === "number") return p.score;
        if (p && typeof p.value === "number") return p.value;
        if (p && typeof p.risk_score === "number") return p.risk_score;
        return null;
      })
      .filter((v) => typeof v === "number" && !Number.isNaN(v));

    if (scores.length < 2) {
      return { sparklinePath: null, sparklineCount: 0 };
    }

    const min = Math.min(...scores);
    const max = Math.max(...scores);
    const range = max - min || 1;

    const width = 100;
    const height = 100;

    const points = scores.map((score, idx) => {
      const x =
        scores.length === 1
          ? width / 2
          : (idx / (scores.length - 1)) * width;
      const normalized = (score - min) / range;
      const y = height - normalized * height;
      return [x, y];
    });

    const d = points
      .map(([x, y], idx) =>
        idx === 0 ? `M ${x.toFixed(1)} ${y.toFixed(1)}` : `L ${x.toFixed(1)} ${y.toFixed(1)}`
      )
      .join(" ");

    return { sparklinePath: d, sparklineCount: scores.length };
  })();

  // --------- Assistant "persona" line based on risk + trend ---------
  const personaLine = (() => {
    if (!hasRealRisk) {
      return "I need a bit more activity from your apps and browsing before I judge your habits.";
    }

    if (levelClass === "low") {
      if (trendDirection === "down") {
        return "You’re tightening things up — your privacy posture is getting even safer.";
      }
      if (trendDirection === "up") {
        return "Score is still low, but I’m noticing a few new data-hungry apps creeping in.";
      }
      return "You’re in a comfortable zone. I’ll tap you if something sketchy pops up.";
    }

    if (levelClass === "medium") {
      if (trendDirection === "up") {
        return "Risk is creeping up — a couple of your recent choices are noisier than usual.";
      }
      if (trendDirection === "down") {
        return "Nice moves — things are trending safer. Keep trimming high-risk apps and behaviors.";
      }
      return "You’re in the middle. A few targeted tweaks could drop this into the safe zone.";
    }

    if (levelClass === "high") {
      if (trendDirection === "up") {
        return "We’re in the red and still moving upward. I’d seriously consider acting on the top recommendations.";
      }
      if (trendDirection === "down") {
        return "You’re still in risky territory, but the needle is finally pointing in the right direction.";
      }
      return "Right now, your digital footprint is noisy. I’d start with the worst offenders in your Top Concerns.";
    }

    return "I’ll keep watching your patterns and surface anything that looks risky or unexpected.";
  })();

  async function handleMarkDone(recId) {
    try {
      await apiPost("/api/recommendations/dismiss", { rec_id: recId, status: "accepted" });
      setAcceptedRecs((prev) => new Set([...prev, recId]));
      toast.success("Marked as done!");
    } catch {
      toast.error("Could not save completion");
    }
  }

  function handleExport() {
    const report = {
      exported_at: new Date().toISOString(),
      risk: {
        score: riskScore,
        level,
        trend: { direction: trendDirection, delta: trendDelta },
      },
      top_concerns,
      flag_summary,
      profile_analysis,
      recommendations,
      narrative,
      last_updated: lastUpdated,
    };

    const blob = new Blob([JSON.stringify(report, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `privacy-report-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success("Report downloaded.");
  }

  return (
    <div className="assistant-overview">
      <div className="ao-header-row">
        <h1 className="page-title">Privacy Risk Overview</h1>
        <div className="ao-header-actions">
          {lastUpdated && (
            <p className="ao-last-updated">
              Last updated: <span>{formatTimestamp(lastUpdated)}</span>
            </p>
          )}
          <button className="ao-print-btn" onClick={handleExport}>
            <Download size={14} />
            Export report
          </button>
        </div>
      </div>

      {/* --------------------------------------------- */}
      {/* OVERALL RISK HERO */}
      {/* --------------------------------------------- */}
      <section className="card ao-risk-hero ao-card-animate">
        <div className="ao-risk-left">
          <div className={`ao-risk-ring ao-risk-${levelClass}`}>
            <div className="ao-risk-ring-inner">
              {hasRealRisk ? (
                <>
                  <div className="ao-risk-score-number">{riskScoreDisplay}</div>
                  <div className="ao-risk-score-label">Risk Score</div>
                </>
              ) : (
                <div className="ao-waiting-text ao-waiting-pulse">
                  WAITING
                  <br />
                  FOR
                  <br />
                  ACTIVITY
                </div>
              )}
            </div>
          </div>

          <div className="ao-risk-meta">
            <div className="ao-risk-level-row">
              <span className={`ao-risk-level-badge ao-risk-${levelClass}`}>
                {levelLabel}
              </span>
              {hasRealRisk && (
                <span className="ao-risk-events">
                  {activity.logs_last_24h ?? 0} events last 24h
                </span>
              )}
            </div>

            <div className="ao-risk-bar-row">
              <div className="ao-risk-bar">
                <div
                  className={`ao-risk-bar-fill ao-risk-${levelClass} ${
                    hasRealRisk ? "ao-risk-bar-has-score" : ""
                  }`}
                  style={{ width: riskBarWidth }}
                />
              </div>
              <span className="ao-risk-bar-label">
                {hasRealRisk
                  ? "0 — Low • 100 — High"
                  : "AssIstant needs a bit more usage to score you."}
              </span>
            </div>

            {/* Sparkline (mini risk history), only if we have enough history */}
            {sparklinePath && (
              <div className="ao-risk-sparkline">
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="ao-risk-sparkline-svg"
                >
                  <defs>
                    <linearGradient
                      id="aoSparklineGradient"
                      x1="0%"
                      y1="0%"
                      x2="100%"
                      y2="0%"
                    >
                      <stop offset="0%" stopColor="#22c55e" />
                      <stop offset="50%" stopColor="#eab308" />
                      <stop offset="100%" stopColor="#ef4444" />
                    </linearGradient>
                  </defs>
                  <path
                    d={sparklinePath}
                    fill="none"
                    stroke="url(#aoSparklineGradient)"
                    strokeWidth="2"
                    strokeLinecap="round"
                    className="ao-risk-sparkline-path"
                  />
                </svg>
                <div className="ao-risk-sparkline-label">
                  Last {sparklineCount} checks
                </div>
              </div>
            )}

            <div className="ao-risk-trend-row">
              <span className="ao-risk-trend-label">Trend</span>
              {hasRealRisk && trendDirection ? (
                <span
                  className={`ao-trend-pill ao-trend-${trendDirection || "flat"}`}
                >
                  {trendDirection === "up" && (
                    <span className="ao-trend-icon-bounce-up">
                      <ArrowUpRight size={14} />
                    </span>
                  )}
                  {trendDirection === "down" && (
                    <span className="ao-trend-icon-bounce-down">
                      <ArrowDownRight size={14} />
                    </span>
                  )}
                  {!["up", "down"].includes(trendDirection) && (
                    <span className="ao-trend-icon-static">
                      <Minus size={14} />
                    </span>
                  )}
                  <span className="ao-trend-text">
                    {trendDirection === "up"
                      ? "Getting riskier"
                      : trendDirection === "down"
                      ? "Getting safer"
                      : "Stable"}
                    {trendDelta !== null && (
                      <> ({trendDelta > 0 ? "+" : ""}{trendDelta})</>
                    )}
                  </span>
                </span>
              ) : (
                <span className="ao-trend-pill ao-trend-flat">
                  <span className="ao-trend-icon-static">
                    <Minus size={14} />
                  </span>
                  <span className="ao-trend-text">
                    No trend yet — not enough data.
                  </span>
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="ao-risk-right">
          <h2 className="ao-card-title">Overall Risk</h2>
          <p className="ao-risk-narrative">
            {narrative.long || (
              hasRealRisk
                ? "Your risk score is calculated — narrative insights will appear after a few more app analyses or browsing sessions."
                : "No data yet. Add apps to your watchlist and install the extension to start generating your privacy narrative."
            )}
          </p>
          <p className="ao-risk-footnote">
            {personaLine}{" "}
            <span className="ao-risk-footnote-tail">
              I’ll keep learning from your app analyses, flags, and logs to
              refine this score over time.
            </span>
          </p>
        </div>
      </section>

      {/* --------------------------------------------- */}
      {/* GRID: Concerns + Flags */}
      {/* --------------------------------------------- */}
      <div className="ao-grid">
        {/* TOP CONCERNS */}
        <section className="card ao-concerns ao-card-animate">
          <div className="ao-section-header">
            <h2 className="ao-card-title">Top Concerns</h2>
            <p className="ao-section-caption">
              The noisiest apps, sites, and behaviors in your current window.
            </p>
          </div>

          {top_concerns.length === 0 && (
            <p className="ao-empty-text">
              No concerning events in the current window. Keep doing what you’re
              doing.
            </p>
          )}

          {top_concerns.map((c) => (
            <div key={c.entity_id} className="concern-item ao-item-animate">
              <div className="concern-header">
                <span className="concern-name">{c.name}</span>
                <span
                  className={`concern-risk concern-${c.severity || "medium"}`}
                >
                  {typeof c.risk_score === "number"
                    ? c.risk_score
                    : c.risk_score || "—"}
                </span>
              </div>

              <div className="concern-details">
                <p className="concern-flags-row">
                  <span>
                    Flags (24h): <strong>{c.flags_last_window}</strong>
                  </span>
                  <span>
                    Flags (7d): <strong>{c.flags_last_7d}</strong>
                  </span>
                </p>
                <p className="concern-notes">{c.notes}</p>
              </div>
            </div>
          ))}
        </section>

        {/* FLAG SUMMARY */}
        <section className="card ao-flags ao-card-animate">
          <div className="ao-section-header">
            <h2 className="ao-card-title">Flag Summary</h2>
            <p className="ao-section-caption">
              Quick view of how often AssIstant had to step in.
            </p>
          </div>

          <div className="ao-flag-summary-row">
            <div className="ao-flag-stat ao-item-animate">
              <span className="ao-flag-label">Total (7d)</span>
              <span className="ao-flag-value">
                {flag_summary.total_flags ?? 0}
              </span>
            </div>
            <div className="ao-flag-stat ao-item-animate">
              <span className="ao-flag-label">Last 24h</span>
              <span className="ao-flag-value">
                {flag_summary.total_flags_24h ?? 0}
              </span>
            </div>
            <div className="ao-flag-stat ao-item-animate">
              <span className="ao-flag-label">Highest severity</span>
              <span className="ao-flag-value">
                {flag_summary.highest_severity || "none"}
              </span>
            </div>
          </div>

          <div className="flag-types">
            {Object.keys(flag_summary.by_type || {}).length === 0 && (
              <p className="ao-empty-text">
                No flags by type yet — AssIstant will categorize them as they
                appear.
              </p>
            )}

            {Object.entries(flag_summary.by_type || {}).map(
              ([type, count]) => (
                <div
                  key={type}
                  className="flag-type-row ao-item-animate-subtle"
                >
                  <span className="flag-type-name">{type}</span>
                  <span className="flag-type-count">{count}</span>
                </div>
              )
            )}
          </div>
        </section>
      </div>

      {/* --------------------------------------------- */}
      {/* PROFILE ANALYSIS */}
      {/* --------------------------------------------- */}
      <section className="card ao-profiles ao-card-animate">
        <div className="ao-profiles-header">
          <div>
            <h2 className="ao-card-title">Profile Analysis</h2>
            <p className="ao-section-caption">
              How your settings line up with your risk tolerance.
            </p>
          </div>
          <button
            className="ao-link-button"
            onClick={() => navigate("/settings")}
          >
            Open Settings Profiles →
          </button>
        </div>

        <div className="active-profile">
          <h3 className="ao-subtitle">
            Active Profile:{" "}
            {profile_analysis.active_profile?.name || "None selected"}
          </h3>

          {profile_analysis.active_profile ? (
            <p className="ao-profile-line">
              Mode:{" "}
              <strong>{profile_analysis.active_profile.mode || "custom"}</strong>{" "}
              · Hardness:{" "}
              <strong>
                {profile_analysis.active_profile.overall_hardness ?? "—"}
              </strong>
            </p>
          ) : (
            <p className="ao-empty-text">
              Choose an active profile in Settings so AssIstant knows how strict
              to be.
            </p>
          )}
        </div>

        <div className="ao-profile-grid">
          <div className="ao-profile-col">
            <h3 className="ao-subtitle">Issues Detected</h3>
            {profile_analysis.issues?.length === 0 && (
              <p className="ao-empty-text">No profile issues detected.</p>
            )}

            {profile_analysis.issues?.map((issue, i) => (
              <div key={i} className="issue-row ao-item-animate-subtle">
                <div className="issue-main">
                  <span className="setting-name">{issue.setting}</span>
                  <span className="setting-change">
                    {String(issue.current_value)} →{" "}
                    <strong>{String(issue.recommended_value)}</strong>
                  </span>
                </div>
                <p className="issue-reason">{issue.reason}</p>
              </div>
            ))}
          </div>

          <div className="ao-profile-col">
            <h3 className="ao-subtitle">Other Profiles</h3>
            {profile_analysis.other_profiles?.length === 0 && (
              <p className="ao-empty-text">
                No additional profiles — create one for travel, work, or
                high-sensitivity browsing.
              </p>
            )}

            {profile_analysis.other_profiles?.map((p) => (
              <div
                key={p.profile_id || p.id}
                className="other-profile-row ao-item-animate-subtle"
              >
                <span className="profile-name">{p.name}</span>
                <span className="profile-mode">{p.mode}</span>
                <span className="profile-hardness">
                  {p.overall_hardness ?? "—"}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* --------------------------------------------- */}
      {/* RISK DIMENSIONS RADAR */}
      {/* --------------------------------------------- */}
      {riskDimensions.length > 0 && (
        <section className="card ao-radar ao-card-animate">
          <div className="ao-section-header">
            <h2 className="ao-card-title">Risk Breakdown</h2>
            <p className="ao-section-caption">
              Six dimensions of your privacy exposure — higher is riskier.
            </p>
          </div>
          <div className="ao-radar-layout">
            <ResponsiveContainer width="100%" height={260}>
              <RadarChart data={riskDimensions} margin={{ top: 8, right: 20, bottom: 8, left: 20 }}>
                <PolarGrid stroke="rgba(255,102,0,0.18)" />
                <PolarAngleAxis
                  dataKey="dimension"
                  tick={{ fontSize: 11, fill: "var(--text-muted, #888)" }}
                />
                <RechartsTooltip
                  formatter={(value) => [`${value}/100`, "Risk"]}
                  contentStyle={{
                    background: "var(--card-bg, #1a1432)",
                    border: "1px solid rgba(255,102,0,0.2)",
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Radar
                  name="Risk"
                  dataKey="score"
                  stroke="#ff6600"
                  fill="rgba(255,102,0,0.12)"
                  fillOpacity={1}
                  strokeWidth={2}
                  dot={{ r: 3, fill: "#ff6600", strokeWidth: 0 }}
                />
              </RadarChart>
            </ResponsiveContainer>
            <div className="ao-radar-legend">
              {riskDimensions.map((d) => (
                <div key={d.dimension} className="ao-radar-legend-row">
                  <span className="ao-radar-legend-label">{d.dimension}</span>
                  <div className="ao-radar-bar-track">
                    <div
                      className="ao-radar-bar-fill"
                      style={{
                        width: `${d.score}%`,
                        background: d.score >= 75 ? "#ff5c7a" : d.score >= 50 ? "#ffa24c" : "#22c55e",
                      }}
                    />
                  </div>
                  <span className="ao-radar-legend-score">{d.score}</span>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* --------------------------------------------- */}
      {/* RECOMMENDATIONS */}
      {/* --------------------------------------------- */}
      <section className="card ao-recs ao-card-animate">
        <div className="ao-recs-header">
          <div>
            <h2 className="ao-card-title">Recommendations</h2>
            <p className="ao-section-caption">
              High-impact changes AssIstant thinks you should consider.
            </p>
          </div>
        </div>

        {recommendations.length === 0 && (
          <p className="ao-empty-text">
            No recommendations at this time. As you analyze more apps and log
            more activity, AssIstant will surface smart privacy moves here.
          </p>
        )}

        {recommendations.map((rec) => {
          const done = acceptedRecs.has(rec.id);
          return (
            <div
              key={rec.id}
              className={`recommendation-row ao-item-animate ${rec.highlight ? "highlight" : ""} ${done ? "rec-done" : ""}`}
            >
              <div className="rec-text">
                <h3 className="rec-title">
                  {done && <span className="rec-done-badge">✓ Done</span>}
                  {rec.title}
                </h3>
                <p className="rec-description">{rec.description}</p>

                {rec.estimated_impact && (
                  <p className="rec-impact">
                    Estimated impact:{" "}
                    <strong>{rec.estimated_impact.risk_delta}</strong>{" "}
                    <span className="rec-impact-confidence">
                      (confidence: {rec.estimated_impact.confidence})
                    </span>
                  </p>
                )}
              </div>

              <div className="rec-actions">
                {!done && (
                  <button
                    className="rec-btn rec-btn--done"
                    onClick={() => handleMarkDone(rec.id)}
                    title="Mark as completed"
                  >
                    ✓ Mark done
                  </button>
                )}
                {rec.requires_confirmation && !done ? (
                  <button
                    className="rec-btn primary"
                    onClick={() => navigate(`/assistant/actions/${rec.id}`)}
                  >
                    Review change
                  </button>
                ) : (!done && (
                  <button className="rec-btn secondary" disabled>
                    Info only
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </section>
    </div>
  );
}
