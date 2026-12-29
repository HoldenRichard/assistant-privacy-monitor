// src/components/RiskScoreBubble.jsx
import { useState, useEffect, useRef } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { X, ExternalLink } from "lucide-react";
import { getSummary } from "../api/summary.js";
import "./RiskScoreBubble.css";

const DIM_COLORS = {
  "App Risk":           "#ff5c7a",
  "Flag Activity":      "#ffa24c",
  "Data Sharing":       "#c084fc",
  "Location Exposure":  "#34d399",
  "Profile Security":   "#60a5fa",
  "Activity Footprint": "#ff6600",
};

function ScoreExplanationModal({ score, level, onClose }) {
  const navigate = useNavigate();
  const [dims, setDims] = useState([]);
  const closeRef = useRef(null);

  useEffect(() => {
    getSummary()
      .then((d) => { if (d?.risk_dimensions) setDims(d.risk_dimensions); })
      .catch(() => {});
    // Focus close button on open for keyboard users
    setTimeout(() => closeRef.current?.focus(), 0);
  }, []);

  const lvl = (level || "unknown").toLowerCase();
  const levelColor = lvl === "high" ? "#ff5c7a" : lvl === "medium" ? "#ffa24c" : "#22c55e";

  return (
    <div className="rsb-modal-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="rsb-modal" role="dialog" aria-modal="true" aria-labelledby="rsb-modal-title">
        <button className="rsb-modal-close" onClick={onClose} aria-label="Close score breakdown" ref={closeRef}><X size={15} /></button>

        <div className="rsb-modal-hero">
          <div className="rsb-modal-score" style={{ borderColor: levelColor, color: levelColor }}>
            <span className="rsb-modal-score-num">{score ?? "—"}</span>
            <span className="rsb-modal-score-lbl">Risk score</span>
            <span className="rsb-modal-score-level">{lvl.toUpperCase()}</span>
          </div>
          <div className="rsb-modal-intro">
            <p className="rsb-modal-p" id="rsb-modal-title">
              Your <strong>Privacy Risk Score</strong> is a 0–100 composite built from six dimensions of your digital activity.
            </p>
            <p className="rsb-modal-p">
              Lower is better. Scores above 75 warrant action.
            </p>
          </div>
        </div>

        {dims.length > 0 && (
          <div className="rsb-dims">
            {dims.map((d) => {
              const color = DIM_COLORS[d.dimension] || "#ff6600";
              return (
                <div key={d.dimension} className="rsb-dim">
                  <div className="rsb-dim-header">
                    <span className="rsb-dim-label">{d.dimension}</span>
                    <span className="rsb-dim-score" style={{ color }}>{d.score}</span>
                  </div>
                  <div className="rsb-dim-bar-track">
                    <div className="rsb-dim-bar-fill" style={{ width: `${d.score}%`, background: color }} />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="rsb-modal-footer">
          <button
            className="rsb-modal-link"
            onClick={() => { onClose(); navigate("/assistant/overview"); }}
          >
            Full overview <ExternalLink size={12} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default function RiskScoreBubble({ score, level }) {
  const [showModal, setShowModal] = useState(false);
  const location = useLocation();

  // Pages where the bubble should NOT appear
  const HIDE_ON = [
    "/assistant/overview",
    "/dashboard",
    "/user/dashboard",
    "/user-dashboard",
    "/chat",
    "/",
  ];

  const shouldHide = HIDE_ON.some((path) =>
    location.pathname.startsWith(path)
  );

  if (shouldHide) return null;

  const lvl = typeof level === "string" ? level.toLowerCase() : null;
  const bubbleClass = lvl ? `risk-bubble-${lvl}` : "";

  return (
    <>
      <div
        className={`risk-bubble ${bubbleClass}`}
        onClick={() => setShowModal(true)}
        role="button"
        aria-label="View risk score breakdown"
        title="Click for score explanation"
      >
        <span className="risk-bubble-score">{score ?? "—"}</span>
        <span className="risk-bubble-label">Risk Score</span>
      </div>

      {showModal && (
        <ScoreExplanationModal
          score={score}
          level={level}
          onClose={() => setShowModal(false)}
        />
      )}
    </>
  );
}
