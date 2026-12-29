// src/components/ErrorBoundary.jsx
import { Component } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, info) {
    // Sentry is initialized in main.jsx — it auto-captures unhandled errors
    console.error("[ErrorBoundary]", error, info.componentStack);
  }

  handleReset() {
    this.setState({ hasError: false, error: null });
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    return (
      <div style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        minHeight: "60vh",
        gap: "1rem",
        padding: "2rem",
        textAlign: "center",
      }}>
        <AlertTriangle size={40} color="var(--risk-high, #ff5c7a)" />
        <h2 style={{ margin: 0, fontSize: "1.25rem" }}>Something went wrong</h2>
        <p style={{ margin: 0, color: "var(--text-muted, #888)", maxWidth: 400 }}>
          {this.state.error?.message || "An unexpected error occurred on this page."}
        </p>
        <div style={{ display: "flex", gap: "0.75rem", marginTop: "0.5rem" }}>
          <button
            onClick={() => this.handleReset()}
            style={{
              display: "flex", alignItems: "center", gap: "0.4rem",
              padding: "0.5rem 1.25rem", borderRadius: "8px",
              background: "var(--accent, #ff6600)", color: "#fff",
              border: "none", cursor: "pointer", fontSize: "0.875rem",
            }}
          >
            <RefreshCw size={14} /> Try again
          </button>
          <button
            onClick={() => window.location.assign("/dashboard")}
            style={{
              padding: "0.5rem 1.25rem", borderRadius: "8px",
              background: "transparent", color: "var(--text-muted, #888)",
              border: "1px solid var(--border, #333)", cursor: "pointer",
              fontSize: "0.875rem",
            }}
          >
            Go to dashboard
          </button>
        </div>
      </div>
    );
  }
}
