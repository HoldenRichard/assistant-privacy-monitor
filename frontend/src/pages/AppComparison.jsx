import usePageTitle from "../hooks/usePageTitle.js";
// src/pages/AppComparison.jsx
// Side-by-side comparison of two analyzed apps.

import { useEffect, useState } from "react";
import { Shield, Activity, Share2, ChevronDown } from "lucide-react";
import {
  LineChart, Line, Tooltip as RechartTooltip, ResponsiveContainer,
} from "recharts";
import "./AppComparison.css";

const RISK_COLOR = { low: "var(--risk-low)", medium: "var(--risk-medium)", high: "var(--risk-high)" };
const RISK_LABEL = { low: "Low", medium: "Medium", high: "High" };

function DimIcon({ id }) {
  if (id === "sharing") return <Share2 size={13} />;
  if (id === "tracking") return <Activity size={13} />;
  return <Shield size={13} />;
}

function ScoreBar({ score, color }) {
  return (
    <div className="cmp-bar-track">
      <div
        className="cmp-bar-fill"
        style={{ width: `${Math.max(2, score)}%`, background: color }}
      />
    </div>
  );
}

function AppSelector({ label, apps, value, onChange }) {
  return (
    <div className="cmp-selector">
      <label className="cmp-selector-label">{label}</label>
      <div className="cmp-select-wrap">
        <select
          className="cmp-select"
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
        >
          <option value="">— Choose an app —</option>
          {apps.map((app) => (
            <option key={app.metadata_id} value={app.metadata_id}>
              {app.display_name} ({app.last_risk_score ?? "?"})
            </option>
          ))}
        </select>
        <ChevronDown size={14} className="cmp-select-arrow" />
      </div>
    </div>
  );
}

function AppColumn({ detail, loading, error }) {
  if (loading) return (
    <div className="cmp-col cmp-col--loading">
      <div className="cmp-skel cmp-skel--badge" />
      <div className="cmp-skel cmp-skel--line" />
      <div className="cmp-skel cmp-skel--line cmp-skel--short" />
      <div className="cmp-skel cmp-skel--line" />
    </div>
  );
  if (error) return <div className="cmp-col cmp-col--error">{error}</div>;
  if (!detail) return <div className="cmp-col cmp-col--placeholder">Select an app to compare</div>;

  const level = detail.last_risk_level || "unknown";
  const score = detail.last_risk_score ?? "—";
  const levelColor = RISK_COLOR[level] || "var(--text-muted)";

  return (
    <div className="cmp-col">
      {/* Risk badge */}
      <div className="cmp-badge" style={{ borderColor: levelColor }}>
        <span className="cmp-badge-score" style={{ color: levelColor }}>
          {score}
        </span>
        <span className="cmp-badge-level" style={{ color: levelColor }}>
          {RISK_LABEL[level] || level} risk
        </span>
      </div>

      {detail.summary && (
        <p className="cmp-summary">{detail.summary}</p>
      )}

      {/* Dimensions */}
      {detail.dimensions?.length > 0 && (
        <section className="cmp-section">
          <h3 className="cmp-section-title">Risk Dimensions</h3>
          {detail.dimensions.map((dim) => {
            const s = dim.score ?? 0;
            const c = s >= 75 ? "#ff5c7a" : s >= 50 ? "#ffa24c" : "#3eca7a";
            return (
              <div key={dim.id} className="cmp-dim">
                <div className="cmp-dim-row">
                  <span className="cmp-dim-icon"><DimIcon id={dim.id} /></span>
                  <span className="cmp-dim-label">{dim.label}</span>
                  <span className="cmp-dim-score" style={{ color: c }}>{s}</span>
                </div>
                <ScoreBar score={s} color={c} />
              </div>
            );
          })}
        </section>
      )}

      {/* Trackers */}
      {detail.trackers?.length > 0 && (
        <section className="cmp-section">
          <h3 className="cmp-section-title">Trackers ({detail.trackers.length})</h3>
          <div className="cmp-tags">
            {detail.trackers.map((t, i) => (
              <span key={i} className={`cmp-tag cmp-tag--${t.risk || "medium"}`}>
                {t.name}
              </span>
            ))}
          </div>
        </section>
      )}

      {/* Practices */}
      {detail.practices?.length > 0 && (
        <section className="cmp-section">
          <h3 className="cmp-section-title">Data Practices</h3>
          <ul className="cmp-practices">
            {detail.practices.slice(0, 5).map((p, i) => (
              <li key={i} className={`cmp-practice cmp-practice--${p.risk || "medium"}`}>
                {p.label || p.id}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function MiniSparkline({ history }) {
  if (!history || history.length < 2) return null;
  const data = history.map((h) => ({ score: h.score }));
  return (
    <div className="cmp-sparkline">
      <p className="cmp-sparkline-label">{history.length} analyses tracked</p>
      <ResponsiveContainer width="100%" height={52}>
        <LineChart data={data}>
          <Line
            type="monotone"
            dataKey="score"
            stroke="#ff6600"
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
          />
          <RechartTooltip
            contentStyle={{
              background: "#161616",
              border: "1px solid rgba(148,163,184,0.2)",
              borderRadius: 8,
              fontSize: "0.75rem",
              color: "#e5e7eb",
            }}
            formatter={(v) => [v, "Score"]}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export default function AppComparison() {
  usePageTitle("Compare Apps");
  const [apps, setApps] = useState([]);
  const [leftId, setLeftId] = useState(null);
  const [rightId, setRightId] = useState(null);
  const [leftDetail, setLeftDetail] = useState(null);
  const [rightDetail, setRightDetail] = useState(null);
  const [leftLoading, setLeftLoading] = useState(false);
  const [rightLoading, setRightLoading] = useState(false);
  const [leftError, setLeftError] = useState(null);
  const [rightError, setRightError] = useState(null);
  const [leftHistory, setLeftHistory] = useState([]);
  const [rightHistory, setRightHistory] = useState([]);

  // Load user app list
  useEffect(() => {
    fetch("/api/user-apps", { credentials: "include" })
      .then((r) => r.json())
      .then((data) => setApps(data || []))
      .catch(() => {});
  }, []);

  function fetchDetail(metadataId, setSide, setLoading, setError) {
    if (!metadataId) { setSide(null); return; }
    setLoading(true);
    setError(null);
    fetch(`/api/app-detail/${metadataId}`, { credentials: "include" })
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then((d) => { setSide(d); })
      .catch((e) => setError(`Could not load detail (${e.message})`))
      .finally(() => setLoading(false));
  }

  function fetchHistory(metadataId, setHistory) {
    if (!metadataId) { setHistory([]); return; }
    fetch(`/api/app-score-history/${metadataId}`, { credentials: "include" })
      .then((r) => r.ok ? r.json() : [])
      .then((d) => setHistory(d || []))
      .catch(() => setHistory([]));
  }

  useEffect(() => {
    fetchDetail(leftId, setLeftDetail, setLeftLoading, setLeftError);
    fetchHistory(leftId, setLeftHistory);
  }, [leftId]);

  useEffect(() => {
    fetchDetail(rightId, setRightDetail, setRightLoading, setRightError);
    fetchHistory(rightId, setRightHistory);
  }, [rightId]);

  // Comparison headline
  const verdict = (() => {
    if (!leftDetail || !rightDetail) return null;
    const ls = leftDetail.last_risk_score ?? 0;
    const rs = rightDetail.last_risk_score ?? 0;
    if (Math.abs(ls - rs) <= 5) return "These two apps have similar privacy risk profiles.";
    const safer = ls < rs ? leftDetail.display_name : rightDetail.display_name;
    const riskier = ls < rs ? rightDetail.display_name : leftDetail.display_name;
    const diff = Math.abs(ls - rs);
    return `${safer} is ${diff} points safer than ${riskier}.`;
  })();

  return (
    <div className="cmp-page">
      <header className="cmp-header">
        <h1 className="cmp-title">App Comparison</h1>
        <p className="cmp-subtitle">
          Select two apps to compare their privacy risk side by side.
        </p>
      </header>

      <div className="cmp-selectors">
        <AppSelector
          label="App A"
          apps={apps.filter((a) => a.metadata_id !== rightId)}
          value={leftId}
          onChange={setLeftId}
        />
        <span className="cmp-vs">vs</span>
        <AppSelector
          label="App B"
          apps={apps.filter((a) => a.metadata_id !== leftId)}
          value={rightId}
          onChange={setRightId}
        />
      </div>

      {verdict && (
        <div className="cmp-verdict">
          {verdict}
        </div>
      )}

      <div className="cmp-columns">
        <div className="cmp-col-header">
          <span className="cmp-col-name">
            {leftDetail?.display_name || "App A"}
          </span>
        </div>
        <div className="cmp-col-header cmp-col-header--right">
          <span className="cmp-col-name">
            {rightDetail?.display_name || "App B"}
          </span>
        </div>

        <div>
          <AppColumn detail={leftDetail} loading={leftLoading} error={leftError} />
          <MiniSparkline history={leftHistory} />
        </div>
        <div>
          <AppColumn detail={rightDetail} loading={rightLoading} error={rightError} />
          <MiniSparkline history={rightHistory} />
        </div>
      </div>
    </div>
  );
}
