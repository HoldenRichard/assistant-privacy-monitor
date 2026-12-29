// src/App.jsx

import { Navigate, Route, Routes } from "react-router-dom";
import { Suspense, lazy, useEffect, useState } from "react";
import { Toaster } from "react-hot-toast";
import Layout from "./Layout.jsx";
import Loading from "./components/Loading.jsx";
import logger from "./utils/logger.js";
import { getSummary } from "./api/summary.js";
import AdminOnlyRoute from "./components/AdminOnlyRoute.jsx";

// AUTH — loaded eagerly (always needed)
import Login from "./pages/Login.jsx";
import ProtectedRoute from "./components/ProtectedRoute.jsx";
import LandingPage from "./pages/LandingPage.jsx";

// Eagerly loaded — hit on every session start
import UserDashboard from "./pages/UserDashboard.jsx";

// Lazy-loaded — split into separate chunks
const UserLogs         = lazy(() => import("./pages/UserLogs.jsx"));
const UserFlags        = lazy(() => import("./pages/UserFlags.jsx"));
const UserApps         = lazy(() => import("./pages/UserApps.jsx"));
const UserSnapshots    = lazy(() => import("./pages/UserSnapshots.jsx"));
const UserSettings     = lazy(() => import("./pages/UserSettings.jsx"));
const UserProfileEditor = lazy(() => import("./pages/UserProfileEditor.jsx"));
const AssistantOverview = lazy(() => import("./pages/AssistantOverview.jsx"));
const AssistantAction  = lazy(() => import("./pages/AssistantAction.jsx"));
const AppComparison    = lazy(() => import("./pages/AppComparison.jsx"));
const PrivacyChat      = lazy(() => import("./pages/PrivacyChat.jsx"));
const AdminDashboard   = lazy(() => import("./pages/AdminDashboard.jsx"));
const UsersPage        = lazy(() => import("./pages/UsersPage.jsx"));
const UserView         = lazy(() => import("./pages/UserView.jsx"));
const LogsPage         = lazy(() => import("./pages/LogsPage.jsx"));
const FlagsPage        = lazy(() => import("./pages/FlagsPage.jsx"));
const AppsPage         = lazy(() => import("./pages/AppsPage.jsx"));
const SnapshotsPage    = lazy(() => import("./pages/SnapshotsPage.jsx"));
const SettingsPage     = lazy(() => import("./pages/SettingsPage.jsx"));
const TimelinePage     = lazy(() => import("./pages/TimelinePage.jsx"));
const ReportCard       = lazy(() => import("./pages/ReportCard.jsx"));
const DomainPage            = lazy(() => import("./pages/DomainPage.jsx"));
const TrackersPage          = lazy(() => import("./pages/TrackersPage.jsx"));
const CustomTrackersPage    = lazy(() => import("./pages/CustomTrackersPage.jsx"));
const UserRulesPage         = lazy(() => import("./pages/UserRulesPage.jsx"));
const PrivacyRulesPage      = lazy(() => import("./pages/PrivacyRulesPage.jsx"));
const AdminExtensionStream  = lazy(() => import("./pages/AdminExtensionStream.jsx"));
const ImpersonationLog      = lazy(() => import("./pages/ImpersonationLog.jsx"));
const NotificationsPage     = lazy(() => import("./pages/NotificationsPage.jsx"));
const MorePage              = lazy(() => import("./pages/MorePage.jsx"));
const NotFound              = lazy(() => import("./pages/NotFound.jsx"));

import RiskScoreBubble from "./components/RiskScoreBubble.jsx";

// Fallback shown while any lazy page loads
function PageFallback() {
  return <Loading rows={3} />;
}

export default function App() {
  const [assistantRisk, setAssistantRisk] = useState(null);

  useEffect(() => {
    const refreshRisk = () => {
      getSummary()
        .then((summary) => setAssistantRisk(summary.risk ?? null))
        .catch((err) => {
          if (err.status === 401) setAssistantRisk(null); // signed out
          else logger.error("Failed to load assistant risk for bubble:", err);
        });
    };
    refreshRisk();

    // Passive refresh every 5 minutes
    const interval = setInterval(refreshRisk, 5 * 60 * 1000);

    // Event-driven refresh after any analysis, or when the signed-in user changes
    window.addEventListener("risk-updated", refreshRisk);

    return () => {
      clearInterval(interval);
      window.removeEventListener("risk-updated", refreshRisk);
    };
  }, []);

  return (
    <>
      <Suspense fallback={<PageFallback />}>
      <Routes>
        {/* ----------------------------- */}
        {/* LOGIN (unauthenticated only) */}
        {/* ----------------------------- */}
        <Route path="/login" element={<Login />} />
        <Route path="/" element={<LandingPage />} />

        {/* ----------------------------- */}
        {/* USER MODE ROUTES */}
        {/* ----------------------------- */}
      <Route element={<Layout isAdmin={false} />}>
        <Route path="/home" element={<Navigate to="/dashboard" replace />} />

        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <UserDashboard />
            </ProtectedRoute>
          }
        />

        <Route
          path="/logs"
          element={
            <ProtectedRoute>
              <UserLogs />
            </ProtectedRoute>
          }
        />

        <Route
          path="/flags"
          element={
            <ProtectedRoute>
              <UserFlags />
            </ProtectedRoute>
          }
        />

        <Route
          path="/apps"
          element={
            <ProtectedRoute>
              <UserApps />
            </ProtectedRoute>
          }
        />

        <Route
          path="/risk-history"
          element={
            <ProtectedRoute>
              <UserSnapshots />
            </ProtectedRoute>
          }
        />

        {/* SETTINGS + PROFILE EDITOR */}
        <Route
          path="/settings"
          element={
            <ProtectedRoute>
              <UserSettings />
            </ProtectedRoute>
          }
        />

        <Route
          path="/settings/profile/:profileId"
          element={
            <ProtectedRoute>
              <UserProfileEditor />
            </ProtectedRoute>
          }
        />

        {/* ASSISTANT */}
        <Route
          path="/assistant/overview"
          element={
            <ProtectedRoute>
              <AssistantOverview />
            </ProtectedRoute>
          }
        />

        <Route
          path="/assistant/actions/:id"
          element={
            <ProtectedRoute>
              <AssistantAction />
            </ProtectedRoute>
          }
        />

        {/* APP COMPARISON */}
        <Route
          path="/compare"
          element={
            <ProtectedRoute>
              <AppComparison />
            </ProtectedRoute>
          }
        />

        {/* PRIVACY CHAT */}
        <Route
          path="/chat"
          element={
            <ProtectedRoute>
              <PrivacyChat />
            </ProtectedRoute>
          }
        />

        {/* PRIVACY TIMELINE */}
        <Route
          path="/timeline"
          element={
            <ProtectedRoute>
              <TimelinePage />
            </ProtectedRoute>
          }
        />

        {/* WEEKLY REPORT CARD */}
        <Route
          path="/report-card"
          element={
            <ProtectedRoute>
              <ReportCard />
            </ProtectedRoute>
          }
        />

        {/* DOMAIN PROFILE */}
        <Route
          path="/domain/:domain"
          element={
            <ProtectedRoute>
              <DomainPage />
            </ProtectedRoute>
          }
        />

        {/* TRACKER LIBRARY */}
        <Route
          path="/trackers"
          element={
            <ProtectedRoute>
              <TrackersPage />
            </ProtectedRoute>
          }
        />

        {/* USER PRIVACY RULES */}
        <Route
          path="/rules"
          element={
            <ProtectedRoute>
              <UserRulesPage />
            </ProtectedRoute>
          }
        />

        {/* NOTIFICATIONS CENTER */}
        <Route
          path="/notifications"
          element={
            <ProtectedRoute>
              <NotificationsPage />
            </ProtectedRoute>
          }
        />
        {/* MORE HUB */}
        <Route
          path="/more"
          element={
            <ProtectedRoute>
              <MorePage />
            </ProtectedRoute>
          }
        />
      </Route>

      {/* ----------------------------- */}
      {/* ADMIN MODE ROUTES */}
      {/* ----------------------------- */}
      <Route element={<Layout isAdmin={true} />}>
        <Route path="/admin" element={<AdminOnlyRoute><AdminDashboard /></AdminOnlyRoute>} />
        <Route path="/admin/users" element={<AdminOnlyRoute><UsersPage /></AdminOnlyRoute>} />
        <Route path="/admin/users/:id" element={<AdminOnlyRoute><UserView /></AdminOnlyRoute>} />
        <Route path="/admin/logs" element={<AdminOnlyRoute><LogsPage /></AdminOnlyRoute>} />
        <Route path="/admin/flags" element={<AdminOnlyRoute><FlagsPage /></AdminOnlyRoute>} />
        <Route path="/admin/apps" element={<AdminOnlyRoute><AppsPage /></AdminOnlyRoute>} />
        <Route path="/admin/snapshots" element={<AdminOnlyRoute><SnapshotsPage /></AdminOnlyRoute>} />
        <Route path="/admin/settings" element={<AdminOnlyRoute><SettingsPage /></AdminOnlyRoute>} />
        <Route path="/admin/custom-trackers" element={<AdminOnlyRoute><CustomTrackersPage /></AdminOnlyRoute>} />
        <Route path="/admin/privacy-rules" element={<AdminOnlyRoute><PrivacyRulesPage /></AdminOnlyRoute>} />
        <Route path="/admin/extension-stream" element={<AdminOnlyRoute><AdminExtensionStream /></AdminOnlyRoute>} />
        <Route path="/admin/impersonation-log" element={<AdminOnlyRoute><ImpersonationLog /></AdminOnlyRoute>} />
      </Route>

      {/* ----------------------------- */}
      {/* FALLBACK — 404                */}
      {/* ----------------------------- */}
      <Route path="*" element={<NotFound />} />
    </Routes>
    </Suspense>

    {/* GLOBAL FLOATING BUBBLE */}
    {assistantRisk && (
      <RiskScoreBubble
        score={assistantRisk.score}
        level={assistantRisk.level}
      />
    )}

    {/* GLOBAL TOAST NOTIFICATIONS */}
    <Toaster
      position="bottom-right"
      toastOptions={{
        style: {
          background: "rgba(15, 23, 42, 0.96)",
          color: "#e5e7eb",
          border: "1px solid rgba(148, 163, 184, 0.2)",
          borderRadius: "12px",
          fontSize: "0.875rem",
          backdropFilter: "blur(12px)",
          boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
        },
        success: { iconTheme: { primary: "#22c55e", secondary: "#0f172a" } },
        error:   { iconTheme: { primary: "#ff5c7a", secondary: "#0f172a" } },
      }}
    />
    </>
  );
}
