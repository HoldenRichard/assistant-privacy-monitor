// src/pages/NotFound.jsx
import { useNavigate } from "react-router-dom";
import { Home, ArrowLeft, Shield } from "lucide-react";

export default function NotFound() {
  const navigate = useNavigate();

  return (
    <div style={{
      minHeight: "100vh",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      gap: "1.5rem",
      padding: "2rem",
      textAlign: "center",
      background: "var(--app-bg, #0a0a0a)",
    }}>
      {/* Glowing shield */}
      <div style={{
        width: 80,
        height: 80,
        borderRadius: "50%",
        background: "rgba(99,102,241,0.1)",
        border: "1px solid rgba(99,102,241,0.3)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        boxShadow: "0 0 40px rgba(99,102,241,0.2)",
      }}>
        <Shield size={32} style={{ color: "var(--accent, #ff6600)" }} />
      </div>

      <div>
        <div style={{
          fontSize: "5rem",
          fontWeight: 800,
          lineHeight: 1,
          color: "var(--text-primary, #f0f2f8)",
          letterSpacing: "-0.05em",
          marginBottom: "0.5rem",
        }}>404</div>
        <h1 style={{
          fontSize: "1.25rem",
          fontWeight: 600,
          color: "var(--text-primary, #f0f2f8)",
          margin: "0 0 0.5rem",
        }}>
          Page not found
        </h1>
        <p style={{
          color: "var(--text-muted, #888)",
          fontSize: "0.9rem",
          maxWidth: 380,
          margin: 0,
          lineHeight: 1.6,
        }}>
          The page you're looking for doesn't exist or has been moved.
          Head back to the dashboard to keep monitoring your privacy.
        </p>
      </div>

      <div style={{ display: "flex", gap: "0.75rem", flexWrap: "wrap", justifyContent: "center" }}>
        <button
          onClick={() => navigate(-1)}
          style={{
            display: "flex", alignItems: "center", gap: "0.4rem",
            padding: "0.6rem 1.25rem",
            borderRadius: "8px",
            border: "1px solid rgba(255,255,255,0.12)",
            background: "transparent",
            color: "var(--text-muted, #888)",
            fontSize: "0.875rem",
            cursor: "pointer",
          }}
        >
          <ArrowLeft size={14} /> Go back
        </button>
        <button
          onClick={() => navigate("/dashboard")}
          style={{
            display: "flex", alignItems: "center", gap: "0.4rem",
            padding: "0.6rem 1.25rem",
            borderRadius: "8px",
            border: "none",
            background: "var(--accent, #ff6600)",
            color: "#fff",
            fontSize: "0.875rem",
            cursor: "pointer",
            boxShadow: "0 0 20px rgba(99,102,241,0.3)",
          }}
        >
          <Home size={14} /> Dashboard
        </button>
      </div>
    </div>
  );
}
