import logger from "../utils/logger.js";
// src/pages/AssistantAction.jsx
// Recommendation review page — shows the selected recommendation
// and lets the user mark it done or dismiss it.

import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { CheckCircle, XCircle, ArrowLeft, Sparkles } from "lucide-react";
import { getSummary } from "../api/summary.js";
import "./AssistantAction.css";

export default function AssistantAction() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [rec, setRec] = useState(null);
  const [err, setErr] = useState(null);
  const [decision, setDecision] = useState(null); // "accepted" | "dismissed"

  useEffect(() => {
    async function load() {
      try {
        const data = await getSummary();
        const recs = data?.recommendations || [];
        const found = recs.find((r) => r.id === id);

        if (!found) {
          setErr(`No recommendation found with id "${id}".`);
        } else {
          setRec(found);
        }
      } catch (e) {
        logger.error(e);
        setErr(e.message);
      } finally {
        setLoading(false);
      }
    }

    load();
  }, [id]);

  if (loading) {
    return (
      <div className="aa-page">
        <div className="aa-skeleton" />
        <div className="aa-skeleton aa-skeleton--sm" />
      </div>
    );
  }

  if (err) {
    return (
      <div className="aa-page">
        <button className="aa-back-btn" onClick={() => navigate("/assistant/overview")}>
          <ArrowLeft size={16} /> Back to overview
        </button>
        <div className="aa-error-card">{err}</div>
      </div>
    );
  }

  // ---- Decision states ----
  if (decision === "accepted") {
    return (
      <div className="aa-page">
        <button className="aa-back-btn" onClick={() => navigate("/assistant/overview")}>
          <ArrowLeft size={16} /> Back to overview
        </button>

        <div className="aa-decision-card aa-decision-card--accepted">
          <div className="aa-decision-icon aa-decision-icon--accepted">
            <CheckCircle size={42} />
          </div>
          <h2 className="aa-decision-title">Got it — marked as done.</h2>
          <p className="aa-decision-body">
            I'll track this recommendation as resolved. Your privacy posture
            improves as you act on these over time. Nice work.
          </p>
          <p className="aa-decision-rec-name">"{rec.title}"</p>
          <button
            className="aa-btn aa-btn--primary"
            onClick={() => navigate("/assistant/overview")}
          >
            Back to overview
          </button>
        </div>
      </div>
    );
  }

  if (decision === "dismissed") {
    return (
      <div className="aa-page">
        <button className="aa-back-btn" onClick={() => navigate("/assistant/overview")}>
          <ArrowLeft size={16} /> Back to overview
        </button>

        <div className="aa-decision-card aa-decision-card--dismissed">
          <div className="aa-decision-icon aa-decision-icon--dismissed">
            <XCircle size={42} />
          </div>
          <h2 className="aa-decision-title">No problem — dismissed.</h2>
          <p className="aa-decision-body">
            I've noted your preference. This recommendation won't be highlighted
            for now. I'll re-surface it later if your risk profile changes.
          </p>
          <p className="aa-decision-rec-name">"{rec.title}"</p>
          <button
            className="aa-btn aa-btn--secondary"
            onClick={() => navigate("/assistant/overview")}
          >
            Back to overview
          </button>
        </div>
      </div>
    );
  }

  // ---- Main review view ----
  const impactDelta = rec.estimated_impact?.risk_delta;
  const impactConf = rec.estimated_impact?.confidence;

  const levelClass =
    impactConf === "high"
      ? "conf-high"
      : impactConf === "medium"
      ? "conf-medium"
      : "conf-low";

  return (
    <div className="aa-page">
      <button
        className="aa-back-btn"
        onClick={() => navigate("/assistant/overview")}
      >
        <ArrowLeft size={16} /> Back to overview
      </button>

      <div className="aa-card">
        {/* Header */}
        <div className="aa-card-header">
          <div className="aa-icon-wrap">
            <Sparkles size={22} />
          </div>
          <div>
            <p className="aa-kicker">AssIstant Recommendation</p>
            <h1 className="aa-title">{rec.title}</h1>
          </div>
        </div>

        {/* Description */}
        <p className="aa-description">{rec.description}</p>

        {/* Impact block */}
        {impactDelta && (
          <div className="aa-impact-block">
            <div className="aa-impact-row">
              <span className="aa-impact-label">Estimated risk change</span>
              <span className="aa-impact-value">{impactDelta}</span>
            </div>
            {impactConf && (
              <div className="aa-impact-row">
                <span className="aa-impact-label">Confidence</span>
                <span className={`aa-conf-pill ${levelClass}`}>
                  {impactConf}
                </span>
              </div>
            )}
          </div>
        )}

        {/* What this means */}
        <div className="aa-explainer">
          <h2 className="aa-explainer-title">What does this mean?</h2>
          <p className="aa-explainer-body">
            This recommendation is based on your current risk score, recent
            flags, and active privacy profile. Taking action on it is expected
            to meaningfully reduce your exposure — the estimated impact range
            accounts for how consistently you apply the change.
          </p>
          <p className="aa-explainer-body">
            Declining it is also fine — I'll keep your overall score accurate
            regardless, and may re-surface this if your patterns shift.
          </p>
        </div>

        {/* Action buttons */}
        <div className="aa-actions">
          <button
            className="aa-btn aa-btn--primary"
            onClick={async () => {
              await fetch("/api/recommendations/dismiss", {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ rec_id: rec.id, status: "accepted" }),
              }).catch(() => {});
              setDecision("accepted");
            }}
          >
            <CheckCircle size={16} />
            Mark as done
          </button>
          <button
            className="aa-btn aa-btn--danger"
            onClick={async () => {
              await fetch("/api/recommendations/dismiss", {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ rec_id: rec.id, status: "dismissed" }),
              }).catch(() => {});
              setDecision("dismissed");
            }}
          >
            <XCircle size={16} />
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}
