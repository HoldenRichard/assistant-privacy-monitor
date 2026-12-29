// src/pages/SettingsPage.jsx
import { useEffect, useState, useCallback, useMemo } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { apiGet, apiPut, apiDelete, apiPost } from "../api/client";
import ConfirmModal from "../components/ConfirmModal";

import "../admin/admin-base.css";
import "../admin/admin-page.css";
import "../admin/admin-card.css";
import "../admin/admin-table.css";

export default function SettingsPage() {
  const [rows, setRows] = useState(null);
  const [busyProfile, setBusyProfile] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [expanded, setExpanded] = useState({}); // user_id → bool

  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("username");

  // Create-profile modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalUserId, setModalUserId] = useState(null);
  const [newProfileName, setNewProfileName] = useState("");
  const [newProfileMode, setNewProfileMode] = useState("Balanced");
  const [newProfileData, setNewProfileData] = useState("");
  const [creatingProfile, setCreatingProfile] = useState(false);

  // -----------------------------
  // DATA LOADING
  // -----------------------------
  const load = useCallback(async () => {
    const res = await apiGet("/api/admin/settings");
    setRows(res || []);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // -----------------------------
  // ACTION HANDLERS
  // -----------------------------
  async function handleSetActive(profileId) {
    if (!profileId) return;
    setBusyProfile(profileId);

    try {
      const res = await apiPut(`/api/settings/set-active/${profileId}`, {});
      if (res?.error) {
        toast.error(res.error);
      } else {
        toast.success("Active profile updated.");
      }
      await load();
    } finally {
      setBusyProfile(null);
    }
  }

  const handleDelete = (profileId) => setConfirmId(profileId);

  async function handleConfirmedDelete() {
    const profileId = confirmId;
    setConfirmId(null);
    setBusyProfile(profileId);

    try {
      const res = await apiDelete(`/api/settings/${profileId}`);
      if (res?.error) {
        toast.error(res.error);
      } else {
        toast.success("Profile deleted.");
      }
      await load();
    } finally {
      setBusyProfile(null);
    }
  }

  function toggleExpand(uid) {
    setExpanded((prev) => ({
      ...prev,
      [uid]: !prev[uid],
    }));
  }

  function openCreateModal(userId) {
    setModalUserId(userId);
    setNewProfileName("");
    setNewProfileMode("Balanced");
    setNewProfileData("");
    setIsModalOpen(true);
  }

  function closeCreateModal() {
    if (creatingProfile) return;
    setIsModalOpen(false);
    setModalUserId(null);
    setNewProfileName("");
    setNewProfileData("");
  }

  async function handleCreateProfile(e) {
    e?.preventDefault();
    if (!modalUserId) return;

    const trimmedName = newProfileName.trim();
    if (!trimmedName) {
      toast.error("Profile name is required.");
      return;
    }

    setCreatingProfile(true);
    try {
      const payload = {
        user_id: modalUserId,
        profile_name: trimmedName,
        mode: newProfileMode,
        data: newProfileData || null,
      };

      const res = await apiPost("/api/settings", payload);
      if (res?.error) {
        toast.error(res.error);
      } else {
        toast.success("Profile created.");
        closeCreateModal();
        await load();
      }
    } finally {
      setCreatingProfile(false);
    }
  }

  // -----------------------------
  // FILTER + SORT
  // -----------------------------
  const processedRows = useMemo(() => {
    if (!rows) return [];

    const normalized = rows.map((u) => ({
      ...u,
      profiles: Array.isArray(u.profiles) ? u.profiles : [],
    }));

    let list = normalized;

    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((user) => {
        const baseMatch =
          (user.username && user.username.toLowerCase().includes(q)) ||
          (user.email && user.email.toLowerCase().includes(q));

        if (baseMatch) return true;

        return user.profiles.some((p) => {
          const nameMatch =
            p.profile_name && p.profile_name.toLowerCase().includes(q);
          const modeMatch = p.mode && p.mode.toLowerCase().includes(q);
          return nameMatch || modeMatch;
        });
      });
    }

    list = [...list].sort((a, b) => {
      const aProfiles = a.profiles || [];
      const bProfiles = b.profiles || [];

      if (sortBy === "profile-count") {
        return bProfiles.length - aProfiles.length;
      }

      if (sortBy === "recent") {
        const aDates = aProfiles.map((p) => p.creation_date || "");
        const bDates = bProfiles.map((p) => p.creation_date || "");
        const aMax = aDates.length ? aDates.sort().slice(-1)[0] : "";
        const bMax = bDates.length ? bDates.sort().slice(-1)[0] : "";
        if (aMax < bMax) return 1;
        if (aMax > bMax) return -1;
        return 0;
      }

      // default: username
      const au = (a.username || "").toLowerCase();
      const bu = (b.username || "").toLowerCase();
      if (au < bu) return -1;
      if (au > bu) return 1;
      return 0;
    });

    return list;
  }, [rows, search, sortBy]);

  const modalUser = useMemo(() => {
    if (!rows || !modalUserId) return null;
    return rows.find((u) => u.user_id === modalUserId) || null;
  }, [rows, modalUserId]);

  // -----------------------------
  // SKELETON LOADING
  // -----------------------------
  if (rows === null) {
    return (
      <section className="admin-page">
        <header className="admin-page-header">
          <h1 className="admin-page-title">Settings Profiles</h1>
          <p className="admin-page-subtitle">
            Manage user privacy configurations, presets, and active modes.
          </p>
        </header>

        <div className="admin-toolbar admin-toolbar--skeleton">
          <div className="admin-skeleton admin-skeleton-input" />
          <div className="admin-skeleton admin-skeleton-select" />
        </div>

        <div className="admin-user-grid">
          {[1, 2, 3].map((i) => (
            <div key={i} className="admin-card admin-user-card">
              <div className="admin-user-card-header">
                <div className="admin-skeleton admin-skeleton-title" />
                <div className="admin-skeleton admin-skeleton-text" />
              </div>
              <div className="admin-skeleton admin-skeleton-table" />
              <div className="admin-user-card-footer">
                <div className="admin-skeleton admin-skeleton-button" />
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  }

  // -----------------------------
  // MAIN RENDER
  // -----------------------------
  const hasResults = processedRows.length > 0;

  return (
    <>
      <ConfirmModal
        isOpen={confirmId !== null}
        title="Delete profile?"
        message="This privacy profile will be permanently removed."
        confirmLabel="Delete"
        onConfirm={handleConfirmedDelete}
        onCancel={() => setConfirmId(null)}
        danger
      />

      <section className="admin-page">
        <header className="admin-page-header">
          <h1 className="admin-page-title">Settings Profiles</h1>
          <p className="admin-page-subtitle">
            Manage user privacy modes, presets, and active configurations across
            your install base.
          </p>
        </header>

        {/* Toolbar: search + sort */}
        <div className="admin-toolbar">
          <div className="admin-toolbar-left">
            <input
              type="text"
              className="admin-input admin-input--search"
              placeholder="Search by username, email, or profile…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <div className="admin-toolbar-right">
            <label className="admin-toolbar-label">
              Sort by:
              <select
                className="admin-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
              >
                <option value="username">Username (A → Z)</option>
                <option value="profile-count">Most profiles</option>
                <option value="recent">Recently created first</option>
              </select>
            </label>
          </div>
        </div>

        {!hasResults ? (
          <p className="admin-empty-state">
            No users or profiles match your search.
          </p>
        ) : (
          <div className="admin-user-grid">
            {processedRows.map((user) => {
              const profiles = user.profiles || [];
              const profileCount = profiles.length;
              const isOpen = expanded[user.user_id];

              return (
                <div
                  key={user.user_id}
                  className={`admin-card admin-user-card ${
                    isOpen ? "admin-user-card--open" : ""
                  }`}
                >
                  {/* HEADER */}
                  <div
                    className="admin-user-card-header admin-user-card-header--clickable"
                    onClick={() => toggleExpand(user.user_id)}
                  >
                    <div>
                      <h2 className="admin-user-name">{user.username}</h2>
                      <p className="admin-user-meta">{user.email}</p>
                    </div>

                    <span
                      className={`admin-pill ${
                        profileCount === 0
                          ? "admin-pill--neutral"
                          : "admin-pill--highlight"
                      }`}
                    >
                      {profileCount} profile{profileCount === 1 ? "" : "s"}
                    </span>
                  </div>

                  {/* COLLAPSIBLE CONTENT */}
                  <div
                    className={`admin-collapse ${
                      isOpen ? "admin-collapse--open" : ""
                    }`}
                  >
                    {profileCount === 0 ? (
                      <p className="admin-empty-state admin-empty-state--inline">
                        This user has no profiles yet.
                      </p>
                    ) : (
                      <div className="admin-table-wrapper admin-table-wrapper--inner">
                        <table className="admin-table admin-table--inner">
                          <thead>
                            <tr>
                              <th>Name</th>
                              <th>Mode</th>
                              <th>Active</th>
                              <th>Created</th>
                              <th />
                            </tr>
                          </thead>

                          <tbody>
                            {profiles.map((p) => (
                              <tr key={p.profile_id}>
                                <td>{p.profile_name}</td>

                                <td className="admin-cell-mono">{p.mode}</td>

                                <td>
                                  {p.is_active ? (
                                    <span className="admin-tag admin-tag--active">
                                      ACTIVE
                                    </span>
                                  ) : (
                                    <span className="admin-tag admin-tag--inactive">
                                      INACTIVE
                                    </span>
                                  )}
                                </td>

                                <td>{p.creation_date || "—"}</td>

                                <td className="admin-cell-actions">
                                  <div className="admin-actions-inline">
                                    <Link
                                      to={`/settings/profile/${p.profile_id}`}
                                      className="admin-link admin-link--subtle"
                                    >
                                      Edit
                                    </Link>

                                    {!p.is_active && (
                                      <button
                                        className="admin-btn admin-btn--xs admin-btn--primary"
                                        disabled={
                                          busyProfile === p.profile_id
                                        }
                                        onClick={() =>
                                          handleSetActive(p.profile_id)
                                        }
                                      >
                                        {busyProfile === p.profile_id
                                          ? "Setting…"
                                          : "Set active"}
                                      </button>
                                    )}

                                    {!p.is_active && (
                                      <button
                                        className="admin-btn admin-btn--xs admin-btn--danger"
                                        disabled={
                                          busyProfile === p.profile_id
                                        }
                                        onClick={() =>
                                          handleDelete(p.profile_id)
                                        }
                                      >
                                        {busyProfile === p.profile_id
                                          ? "Deleting…"
                                          : "Delete"}
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* CREATE PROFILE CTA */}
                  <div className="admin-user-card-footer">
                    <button
                      className="admin-btn admin-btn--subtle admin-btn--full"
                      onClick={() => openCreateModal(user.user_id)}
                    >
                      + Create new profile
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* CREATE PROFILE MODAL */}
      {isModalOpen && (
        <div className="admin-modal-backdrop">
          <div className="admin-modal">
            <header className="admin-modal-header">
              <h2 className="admin-modal-title">
                Create profile
                {modalUser ? ` for ${modalUser.username}` : ""}
              </h2>
            </header>

            <form className="admin-modal-body" onSubmit={handleCreateProfile}>
              <div className="admin-form-row">
                <label className="admin-label">
                  Profile name
                  <input
                    type="text"
                    className="admin-input"
                    value={newProfileName}
                    onChange={(e) => setNewProfileName(e.target.value)}
                    placeholder="e.g. Default, Locked Down, Work Mode"
                    required
                  />
                </label>
              </div>

              <div className="admin-form-row admin-form-row--columns">
                <label className="admin-label">
                  Mode
                  <select
                    className="admin-select"
                    value={newProfileMode}
                    onChange={(e) => setNewProfileMode(e.target.value)}
                  >
                    <option value="Balanced">Balanced</option>
                    <option value="Locked Down">Locked Down</option>
                    <option value="Open">Open</option>
                  </select>
                </label>
              </div>

              <div className="admin-form-row">
                <label className="admin-label">
                  Advanced data (optional)
                  <textarea
                    className="admin-input admin-input--textarea"
                    rows={4}
                    value={newProfileData}
                    onChange={(e) => setNewProfileData(e.target.value)}
                    placeholder='Optional JSON or notes, e.g. {"llm":"gpt-5","tracking":false}'
                  />
                </label>
              </div>

              <footer className="admin-modal-footer">
                <button
                  type="button"
                  className="admin-btn admin-btn--subtle"
                  onClick={closeCreateModal}
                  disabled={creatingProfile}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="admin-btn admin-btn--primary"
                  disabled={creatingProfile}
                >
                  {creatingProfile ? "Creating…" : "Create profile"}
                </button>
              </footer>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
