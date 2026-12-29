import usePageTitle from "../hooks/usePageTitle.js";
// src/pages/ReportCard.jsx
// B4 — Weekly privacy report card

import { useEffect, useState } from "react";
import { Download, Printer } from "lucide-react";
import { apiGet } from "../api/client";
import Loading from "../components/Loading";
import toast from "react-hot-toast";
import "./ReportCard.css";

function formatDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

const GRADE_COLOR = { A: "var(--risk-low)", B: "var(--grade-b)", C: "var(--risk-medium)", D: "var(--grade-d)", F: "var(--risk-high)", "N/A": "#888" };

export default function ReportCard() {
  usePageTitle("Report Card");
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    apiGet("/api/report-card", 30000)
      .then((data) => setReport(data))
      .catch((e) => setError(e.message || "Failed to load report card"))
      .finally(() => setLoading(false));
  }, []);

  function handleDownload() {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `privacy-report-card-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success("Report downloaded");
  }

  if (loading) return <Loading />;
  if (error) return <div className="user-page"><p className="user-page-error">{error}</p></div>;
  if (!report) return null;

  const gradeColor = GRADE_COLOR[report.grade] || "#888";
  const delta = report.risk?.delta;

  return (
    <div className="report-card-page user-page">
      <header className="user-page-header">
        <div>
          <h1 className="user-page-title">Weekly Report Card</h1>
          <p className="user-page-subtitle">
            {formatDate(report.period?.start)} — {formatDate(report.period?.end)}
          </p>
        </div>
        <button className="rc-download-btn" onClick={handleDownload}>
          <Download size={14} /> Export JSON
        </button>
        <button className="rc-download-btn" onClick={() => {
          const prev = document.title;
          document.title = `Privacy-Report-Card-${new Date().toISOString().slice(0, 10)}`;
          window.print();
          document.title = prev;
        }}>
          <Printer size={14} /> Print / PDF
        </button>
      </header>

      {/* Grade hero */}
      <div className="rc-hero">
        <div className="rc-grade-ring" style={{ borderColor: gradeColor, color: gradeColor }}>
          <span className="rc-grade-letter">{report.grade}</span>
          <span className="rc-grade-label">Privacy Grade</span>
        </div>
        <div className="rc-hero-meta">
          <p className="rc-hero-user">{report.user?.username}</p>
          <p className="rc-hero-email">{report.user?.email}</p>
          {report.risk?.current_score != null && (
            <p className="rc-hero-score">
              Risk score: <strong style={{ color: gradeColor }}>{report.risk.current_score}</strong>
              {delta != null && (
                <span className={`rc-delta ${delta > 0 ? "rc-delta--up" : delta < 0 ? "rc-delta--down" : ""}`}>
                  {delta > 0 ? " ▲ +" : " ▼ "}{delta}
                </span>
              )}
            </p>
          )}
        </div>
      </div>

      {/* Stats grid */}
      <div className="rc-grid">
        <div className="rc-card">
          <span className="rc-card-label">Flags this week</span>
          <span className="rc-card-value" style={{ color: report.flags?.total > 0 ? "var(--risk-medium)" : "var(--risk-low)" }}>
            {report.flags?.total ?? 0}
          </span>
          {report.flags?.high_severity > 0 && (
            <span className="rc-card-sub">{report.flags.high_severity} high severity</span>
          )}
        </div>

        <div className="rc-card">
          <span className="rc-card-label">Events logged</span>
          <span className="rc-card-value">{report.activity?.events ?? 0}</span>
        </div>

        <div className="rc-card">
          <span className="rc-card-label">Apps analyzed</span>
          <span className="rc-card-value">{report.activity?.apps_analyzed ?? 0}</span>
        </div>

        <div className="rc-card">
          <span className="rc-card-label">Recs completed</span>
          <span className="rc-card-value" style={{ color: "var(--risk-low)" }}>
            {report.completed_recommendations ?? 0}
          </span>
        </div>
      </div>

      {/* Apps analyzed this week */}
      {report.activity?.apps?.length > 0 && (
        <section className="rc-section">
          <h2 className="rc-section-title">Apps analyzed this week</h2>
          <div className="rc-apps">
            {report.activity.apps.map((app, i) => (
              <div key={i} className="rc-app-row">
                <span className="rc-app-name">{app.name}</span>
                <span className={`rc-app-level rc-level--${app.level || "unknown"}`}>
                  {app.level || "unknown"}
                </span>
                <span className="rc-app-score">{app.score ?? "—"}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
