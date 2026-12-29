import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import * as Sentry from "@sentry/react";
import App from "./App.jsx";
import { ThemeProvider } from "./ThemeContext.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";

import "./index.css";
import "./theme.css";
import "./App.css";

// In production, patch fetch so all /api/* requests go to the deployed backend.
// This avoids touching every bare fetch("/api/...") call across the codebase.
const _apiBase = import.meta.env.VITE_API_URL ?? "";
if (_apiBase) {
  const _origFetch = window.fetch.bind(window);
  window.fetch = (url, ...args) => {
    if (typeof url === "string" && url.startsWith("/api/")) {
      url = `${_apiBase}${url}`;
    }
    return _origFetch(url, ...args);
  };
}

// Sentry frontend error monitoring.
// Set VITE_SENTRY_DSN in frontend/.env to enable.
const VITE_SENTRY_DSN = import.meta.env.VITE_SENTRY_DSN;
if (VITE_SENTRY_DSN) {
  Sentry.init({
    dsn: VITE_SENTRY_DSN,
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: 0.1,
    replaysSessionSampleRate: 0,
  });
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </ThemeProvider>
    </BrowserRouter>
  </React.StrictMode>
);
