import { Navigate } from "react-router-dom";
import useAuthCheck from "../hooks/useAuthCheck";

export default function ProtectedRoute({ children }) {
  const auth = useAuthCheck();

  if (auth.loading) {
    return (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          height: "100vh",
          flexDirection: "column",
          gap: "1rem",
          color: "var(--text-muted, #888)",
          fontFamily: "inherit",
        }}
      >
        <div
          style={{
            width: 36,
            height: 36,
            borderRadius: "50%",
            border: "3px solid var(--border-color, #333)",
            borderTopColor: "var(--accent, #ff6600)",
            animation: "spin 0.8s linear infinite",
          }}
        />
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
        <span style={{ fontSize: "0.875rem", letterSpacing: "0.02em" }}>
          Checking session…
        </span>
      </div>
    );
  }

  if (!auth.authenticated) {
    return <Navigate to="/login" replace />;
  }

  return children;
}
