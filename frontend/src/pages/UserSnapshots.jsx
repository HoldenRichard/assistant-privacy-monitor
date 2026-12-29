import usePageTitle from "../hooks/usePageTitle.js";
import logger from "../utils/logger.js";
// src/pages/UserSnapshots.jsx

import { useEffect, useState } from "react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import { useCurrentUser } from "../hooks/useCurrentUser";
import { apiGet } from "../api/client";
import Loading from "../components/Loading";
import "./UserSnapshots.css";

function formatAxisDate(ts) {
  if (!ts) return "";
  const d = new Date(ts.includes("T") ? ts : ts.replace(" ", "T") + "Z");
  if (isNaN(d.getTime())) return ts.slice(0, 10);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatTimestamp(ts) {
  if (!ts) return "No timestamp";
  if (typeof ts === "string") {
    if (ts.includes(" ")) return ts;
    return ts.replace("T", " ").split(".")[0].replace("Z", "");
  }
  return String(ts);
}

function riskColor(score) {
  if (score >= 75) return "var(--risk-high)";
  if (score >= 50) return "var(--risk-medium)";
  return "var(--risk-low)";
}

function CustomTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  // Read from payload[0].payload (the actual data object) so each point
  // shows its own score and date, even when multiple share the same axis label.
  const { score, label } = payload[0]?.payload ?? {};
  return (
    <div className="snap-tooltip">
      <p className="snap-tooltip-date">{label}</p>
      <p className="snap-tooltip-score" style={{ color: riskColor(score) }}>
        Score: <strong>{score}</strong>
      </p>
    </div>
  );
}

export default function UserSnapshots() {
  usePageTitle("Risk History");
  const { user, loading: sessionLoading } = useCurrentUser();

  const [snapshots, setSnapshots] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (sessionLoading) return;
    if (!user) return;

    apiGet(`/api/snapshots/user/${user.user_id}`)
      .then((res) => setSnapshots(res || []))
      .catch((err) => {
        logger.error("Failed to load snapshots:", err);
        setError("Could not load your risk history. Try refreshing.");
        // leave snapshots as null so the error message shows exclusively
      });
  }, [user, sessionLoading]);

  if (sessionLoading || (snapshots === null && !error)) return <Loading />;

  // When there's an error, snapshots is null — render error-only view
  if (error) {
    return (
      <div className="user-page user-snapshots-page">
        <header className="user-page-header">
          <h1 className="user-page-title">Risk History</h1>
          <p className="user-page-subtitle">
            Snapshots track how your privacy risk score changed over time.
          </p>
        </header>
        <p className="user-page-error" role="alert">{error}</p>
      </div>
    );
  }

  const hasChart = snapshots.length >= 2;
  const latest = snapshots.length > 0 ? snapshots[snapshots.length - 1] : null;
  const earliest = snapshots.length > 0 ? snapshots[0] : null;
  const delta =
    latest && earliest && latest.score != null && earliest.score != null
      ? latest.score - earliest.score
      : null;

  const chartData = snapshots.map((s) => ({
    label: formatAxisDate(s.timestamp),
    score: s.score,
  }));

  return (
    <div className="user-page user-snapshots-page">
      <header className="user-page-header">
        <h1 className="user-page-title">Risk History</h1>
        <p className="user-page-subtitle">
          Snapshots track how your privacy risk score changed over time.
        </p>
      </header>

      {/* Recharts area chart — shown when we have ≥2 data points */}
      {hasChart && (
        <div className="snapshots-chart-card">
          <div className="snapshots-chart-header">
            <span className="snapshots-chart-title">Risk score over time</span>
            <div className="snapshots-chart-stats">
              <span className="snapshots-stat">
                Latest:{" "}
                <strong style={{ color: riskColor(latest?.score ?? 50) }}>
                  {latest?.score ?? "—"}
                </strong>
              </span>
              {delta !== null && (
                <span
                  className={`snapshots-stat ${
                    delta > 0 ? "stat-up" : delta < 0 ? "stat-down" : ""
                  }`}
                >
                  {delta > 0 ? "▲ +" : delta < 0 ? "▼ " : "— "}
                  {Math.abs(delta)} pts
                </span>
              )}
              <span className="snapshots-stat">
                {snapshots.length} snapshots
              </span>
            </div>
          </div>

          <ResponsiveContainer width="100%" height={180}>
            <AreaChart
              data={chartData}
              margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
            >
              <defs>
                <linearGradient id="scoreGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#ff6600" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#ff6600" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--card-border)"
                vertical={false}
              />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: "var(--text-muted, #888)" }}
                tickLine={false}
                axisLine={false}
                interval="preserveStartEnd"
              />
              <YAxis
                domain={[0, 100]}
                ticks={[0, 25, 50, 75, 100]}
                tick={{ fontSize: 11, fill: "var(--text-muted, #888)" }}
                tickLine={false}
                axisLine={false}
                width={32}
              />
              <Tooltip content={<CustomTooltip />} />
              <ReferenceLine
                y={75}
                stroke="#ff5c7a"
                strokeDasharray="4 3"
                strokeOpacity={0.5}
              />
              <ReferenceLine
                y={50}
                stroke="#ffa24c"
                strokeDasharray="4 3"
                strokeOpacity={0.5}
              />
              <Area
                type="monotone"
                dataKey="score"
                stroke="#ff6600"
                strokeWidth={2.5}
                fill="url(#scoreGrad)"
                dot={{ r: 3, fill: "#ff6600", strokeWidth: 0 }}
                activeDot={{ r: 5, fill: "#ff6600", strokeWidth: 2, stroke: "#fff" }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}

      {!error && snapshots.length === 0 ? (
        <div className="user-empty-state">
          <svg className="user-empty-icon" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M8 36l10-12 8 8 8-14 8 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
            <rect x="8" y="8" width="32" height="32" rx="6" stroke="currentColor" strokeWidth="2"/>
          </svg>
          <p className="user-empty-title">No risk history yet</p>
          <p className="user-empty-body">Snapshots are recorded automatically each time you analyze an app. Run your first analysis to start tracking.</p>
        </div>
      ) : (
        <div className="user-grid">
          {[...snapshots].reverse().map((snap) => (
            <article key={snap.snapshot_id} className="user-card snapshot-card">
              <div className="user-card-header">
                <div>
                  <h2 className="user-card-title">
                    Snapshot #{snap.snapshot_id}
                  </h2>
                  <p className="user-card-meta">
                    {formatTimestamp(snap.timestamp)}
                  </p>
                </div>

                <span
                  className={`user-pill ${
                    snap.score >= 75
                      ? "pill-risk-high"
                      : snap.score >= 50
                      ? "pill-risk-medium"
                      : "pill-risk-low"
                  }`}
                >
                  Score: {snap.score ?? "N/A"}
                </span>
              </div>

              {snap.notes && (
                <p className="user-card-body-muted">{snap.notes}</p>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
