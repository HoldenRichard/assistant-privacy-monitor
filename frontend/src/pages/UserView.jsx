// src/pages/UserView.jsx
import { useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { apiGet } from "../api/client";
import Loading from "../components/Loading";
import "./UserView.css";

import {
  Shield,
  Flag,
  Activity,
  AppWindow,
  BarChart3,
  Images,
  Sparkles,
} from "lucide-react";

export default function UserView() {
  const { id } = useParams();
  const navigate = useNavigate();

  const [data, setData] = useState(null);

  useEffect(() => {
    apiGet(`/api/dashboard/user/${id}`).then(setData);
  }, [id]);

  if (!data) return <Loading />;

  const { user, logs = [], flags = [], snapshots = [], settings = [] } = data;

  const lastSnapshot = snapshots.at(-1);
  const lastScore = lastSnapshot?.score ?? "—";

  return (
    <div className="user-view-page">
      <header className="uv-header">
        <div>
          <div className="uv-kicker">ADMIN</div>
          <h1>{user.username}</h1>
          <p className="uv-subtitle">{user.email}</p>
        </div>
      </header>

      <div className="uv-card-grid">
        <button className="uv-card" onClick={() => navigate(`/admin/settings`)}>
          <div className="uv-card-icon"><Shield size={20} /></div>
          <h2 className="uv-card-title">Privacy Profiles</h2>
          <p className="uv-card-meta">{settings.length} profiles</p>
          <p className="uv-card-body">Manage this user's privacy configuration.</p>
          <span className="uv-card-link">Open settings</span>
        </button>

        <button className="uv-card" onClick={() => navigate(`/admin/flags`)}>
          <div className="uv-card-icon"><Flag size={20} /></div>
          <h2 className="uv-card-title">Privacy Flags</h2>
          <p className="uv-card-meta">{flags.length} flags</p>
          <span className="uv-card-link">View flags</span>
        </button>

        <button className="uv-card" onClick={() => navigate(`/admin/logs`)}>
          <div className="uv-card-icon"><Activity size={20} /></div>
          <h2 className="uv-card-title">Activity Logs</h2>
          <p className="uv-card-meta">{logs.length} events</p>
          <span className="uv-card-link">View logs</span>
        </button>

        <button className="uv-card" onClick={() => navigate(`/admin/apps`)}>
          <div className="uv-card-icon"><AppWindow size={20} /></div>
          <h2 className="uv-card-title">Apps</h2>
          <span className="uv-card-link">Open apps</span>
        </button>

        <button className="uv-card" onClick={() => navigate(`/admin/snapshots`)}>
          <div className="uv-card-icon"><BarChart3 size={20} /></div>
          <h2 className="uv-card-title">Overall Risk</h2>
          <p className="uv-card-meta">{lastScore}</p>
          <span className="uv-card-link">Open snapshots</span>
        </button>

        <button className="uv-card uv-card-wide" onClick={() => navigate(`/admin/settings`)}>
          <div className="uv-card-icon"><Sparkles size={20} /></div>
          <h2 className="uv-card-title">Assistant Summary</h2>
          <p className="uv-card-body">
            Quick access to this user’s modes, flags, and app behavior.
          </p>
          <span className="uv-card-link">Open assistant settings</span>
        </button>
      </div>
    </div>
  );
}
