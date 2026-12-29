import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import logger from "../utils/logger.js";
import { apiGet } from "../api/client";
import { invalidateSessionCache } from "../hooks/useCurrentUser";
import { demoSignIn, passkeyError, passkeySupported, signIn, signUp } from "../utils/passkey.js";
import "./Login.css";

export default function Login() {
  const [username, setUsername] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(null); // "signin" | "signup" | "demo"
  const [success, setSuccess] = useState(false);
  const [demoLogin, setDemoLogin] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    apiGet("/api/session").then((s) => setDemoLogin(!!s.demo_login)).catch(() => {});
  }, []);

  async function run(kind, action) {
    setError("");
    setBusy(kind);
    try {
      await action();
      invalidateSessionCache();
      setSuccess(true);
      setTimeout(() => navigate("/dashboard"), 600);
    } catch (err) {
      logger.error("Sign-in error:", err);
      setError(passkeyError(err));
    } finally {
      setBusy(null);
    }
  }

  function withUsername(kind, action) {
    const name = username.trim();
    if (!name) {
      setError("Enter a username first.");
      return;
    }
    run(kind, () => action(name));
  }

  return (
    <div className={`login-shell${success ? " login-shell--success" : ""}`}>
      <div className="login-card">
        {/* Logo / wordmark */}
        <div className="login-logo">
          <span className="login-logo-icon">🛡</span>
          <span className="login-logo-text">AssIstant</span>
        </div>

        <h1 className="login-title">Welcome</h1>
        <p className="login-subtitle">
          {passkeySupported
            ? "Sign in with your fingerprint, face, PIN or security key. No password."
            : "This browser doesn't support passkeys. Try a recent Chrome, Edge, Safari or Firefox."}
        </p>

        {passkeySupported && (
          <>
            <button
              type="button"
              className="login-btn"
              onClick={() => run("signin", signIn)}
              disabled={!!busy}
            >
              {busy === "signin" ? "Waiting for passkey…" : "Sign in with passkey"}
            </button>
            <div className="login-divider">
              <span>new here?</span>
            </div>
          </>
        )}

        <form
          className="login-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (passkeySupported) withUsername("signup", signUp);
          }}
        >
          <label className="login-label" htmlFor="username">
            Username
          </label>
          <input
            id="username"
            className="login-input"
            type="text"
            autoComplete="username"
            maxLength={64}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />

          {error && <p className="login-error" role="alert" aria-live="polite">{error}</p>}

          {passkeySupported && (
            <button type="submit" className="login-btn login-btn--passkey" disabled={!!busy}>
              {busy === "signup" ? "Waiting for passkey…" : "Create account"}
            </button>
          )}
          {demoLogin && (
            <button
              type="button"
              className="login-btn login-btn--passkey"
              onClick={() => withUsername("demo", demoSignIn)}
              disabled={!!busy}
            >
              {busy === "demo" ? "Signing in…" : "Demo sign-in (local only)"}
            </button>
          )}
        </form>

        {passkeySupported && (
          <p className="login-hint">
            Your passkey is the only way in, so add a spare from <em>Settings → Passkeys</em>.
          </p>
        )}
      </div>
    </div>
  );
}
