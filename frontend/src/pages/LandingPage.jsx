import { useNavigate } from "react-router-dom";
import { Activity, Bell, Eye, Lock, ArrowRight, ChevronRight } from "lucide-react";
import "./LandingPage.css";

const CIRCUMFERENCE = 2 * Math.PI * 54;

function ScoreRing() {
  return (
    <div className="lp-ring-wrap">
      <svg className="lp-ring-svg" viewBox="0 0 120 120" width="160" height="160">
        <circle className="lp-ring-track" cx="60" cy="60" r="54" />
        <circle
          className="lp-ring-fill"
          cx="60" cy="60" r="54"
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE}
          style={{ "--circ": CIRCUMFERENCE }}
        />
      </svg>
      <div className="lp-ring-label">
        <span className="lp-ring-num">67</span>
        <span className="lp-ring-sub">/ 100</span>
      </div>
      <div className="lp-ring-badge">MEDIUM RISK</div>
    </div>
  );
}

function FeatureCard({ icon, title, desc }) {
  const Icon = icon;
  return (
    <div className="lp-feat-card">
      <div className="lp-feat-icon">
        <Icon size={20} />
      </div>
      <h3 className="lp-feat-title">{title}</h3>
      <p className="lp-feat-desc">{desc}</p>
    </div>
  );
}

function Step({ n, label, sub }) {
  return (
    <div className="lp-step">
      <div className="lp-step-num">{n}</div>
      <div className="lp-step-body">
        <div className="lp-step-label">{label}</div>
        <div className="lp-step-sub">{sub}</div>
      </div>
    </div>
  );
}

export default function LandingPage() {
  const navigate = useNavigate();

  return (
    <div className="lp-root">
      <a href="#lp-main-content" className="lp-skip-link">Skip to main content</a>

      {/* ── Nav ── */}
      <nav className="lp-nav">
        <div className="lp-nav-inner">
          <div className="lp-logo">
            <Lock size={16} />
            <span>AssIstant</span>
          </div>
          <button className="lp-nav-cta" onClick={() => navigate("/login")}>
            Sign in <ChevronRight size={14} />
          </button>
        </div>
      </nav>

      {/* ── Hero ── */}
      <section className="lp-hero" id="lp-main-content">
        <div className="lp-hero-content">
          <h1 className="lp-headline">
            See what your apps<br />are actually doing.
          </h1>

          <p className="lp-subheadline">
            AssIstant scores every app you use for privacy risk, watches for trackers
            across your browsing, and flags anything that looks off. No subscriptions.
            No marketing.
          </p>

          <button className="lp-btn-primary" onClick={() => navigate("/login")}>
            Get started
            <ArrowRight size={16} />
          </button>
        </div>

        <div className="lp-hero-visual">
          <ScoreRing />
          <div className="lp-hero-tags">
            <span className="lp-tag lp-tag--high">Fingerprinting +30</span>
            <span className="lp-tag lp-tag--med">Advertising +18</span>
            <span className="lp-tag lp-tag--low">Analytics +10</span>
          </div>
        </div>
      </section>

      {/* ── Features ── */}
      <section className="lp-section lp-features">
        <h2 className="lp-section-title">What it does</h2>
        <div className="lp-feat-grid">
          <FeatureCard
            icon={Eye}
            title="Tracker detection"
            desc="The browser extension logs every network request and flags trackers by type — fingerprinting, session replay, advertising networks, and more."
          />
          <FeatureCard
            icon={Activity}
            title="Risk scoring"
            desc="Combines app data practices, privacy policy analysis, and live tracker behavior into a single 0–100 score that updates as you browse."
          />
          <FeatureCard
            icon={Bell}
            title="Specific flags"
            desc="Not just a score. Know which app is sharing your location, which site is fingerprinting you, and exactly why the number went up."
          />
        </div>
      </section>

      {/* ── How It Works ── */}
      <section className="lp-section lp-how">
        <div className="lp-how-inner">
          <div className="lp-how-text">
            <h2 className="lp-section-title">How it works</h2>
            <p className="lp-section-sub">
              Add the apps you use, install the extension, and your privacy picture
              builds up over time. The more you use it, the more accurate the score.
            </p>
          </div>
          <div className="lp-steps">
            <Step
              n="1"
              label="Add your apps"
              sub="Search the catalog or drop in any URL. Claude reads the privacy policy so you don't have to."
            />
            <Step
              n="2"
              label="Install the extension"
              sub="Logs every tracker it sees — fingerprinting scripts, ad networks, session replay tools."
            />
            <Step
              n="3"
              label="Watch your score"
              sub="Your dashboard builds over time: scores, trends, flags, and what changed."
            />
          </div>
        </div>
      </section>

      {/* ── Bottom CTA ── */}
      <section className="lp-cta-section">
        <h2 className="lp-cta-title">Ready to see your exposure?</h2>
        <button className="lp-btn-primary lp-btn-large" onClick={() => navigate("/login")}>
          Sign in
          <ArrowRight size={18} />
        </button>
      </section>

      {/* ── Footer ── */}
      <footer className="lp-footer">
        <div className="lp-logo lp-footer-logo">
          <Lock size={14} />
          <span>AssIstant</span>
        </div>
        <p className="lp-footer-copy">A privacy risk dashboard. Built as a CS project.</p>
      </footer>
    </div>
  );
}
