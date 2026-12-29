import usePageTitle from "../hooks/usePageTitle.js";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { apiGet, apiPost, apiDelete } from "../api/client";
import { invalidateSessionCache } from "../hooks/useCurrentUser";
import ConfirmModal from "../components/ConfirmModal";
import Loading from "../components/Loading";

const styles = {
  page: {
    padding: "32px 40px",
    maxWidth: "1200px",
    margin: "0 auto",
  },
  title: {
    fontSize: "32px",
    fontWeight: 700,
    marginBottom: 4,
  },
  subtitle: {
    opacity: 0.7,
    marginBottom: 32,
  },
  createCard: {
    padding: "24px",
    borderRadius: "16px",
    marginBottom: "32px",
  },
  form: {
    display: "grid",
    gridTemplateColumns: "repeat(3, 1fr) auto",
    gap: "16px",
  },
  input: {
    padding: "10px 14px",
    borderRadius: "10px",
    border: "1px solid rgba(255,255,255,0.15)",
  },
  createButton: {
    padding: "10px 16px",
    borderRadius: "10px",
    background: "#6b4bff",
    color: "#fff",
    border: "none",
    cursor: "pointer",
  },
  cardGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
    gap: "24px",
  },
  userCard: {
    padding: "20px 24px",
    borderRadius: "16px",
    display: "flex",
    flexDirection: "column",
    gap: "10px",
  },
  username: {
    fontSize: "20px",
    fontWeight: 600,
  },
  userEmail: {
    opacity: 0.75,
  },
  userDate: {
    opacity: 0.55,
  },
  actions: {
    display: "flex",
    gap: "12px",
    marginTop: "12px",
  },
  editButton: {
    padding: "8px 14px",
    borderRadius: "8px",
    background: "#d9c6ff",
    border: "none",
    cursor: "pointer",
  },
  dangerButton: {
    padding: "8px 14px",
    borderRadius: "8px",
    background: "#ffe5ea",
    border: "none",
    cursor: "pointer",
  },
};

const PAGE_SIZE = 20;

export default function UsersPage() {
  usePageTitle("Admin — Users");
  const [users, setUsers] = useState(null);
  const [confirmId, setConfirmId] = useState(null);
  const [page, setPage] = useState(0);
  const navigate = useNavigate();
  const [form, setForm] = useState({
    username: "",
    email: "",
    created_at: "",
  });

  useEffect(() => {
    apiGet("/api/users").then((res) => setUsers(res || []));
  }, []);

  async function handleCreate(e) {
    e.preventDefault();
    const res = await apiPost("/api/users", form);
    if (res.error) {
      toast.error(res.error);
    } else {
      toast.success("User created.");
    }
    const updated = await apiGet("/api/users");
    setUsers(updated || []);
    setForm({ username: "", email: "", created_at: "" });
  }

  const handleDelete = (id) => setConfirmId(id);

  async function handleImpersonate(userId) {
    try {
      const res = await fetch(`/api/admin/impersonate/${userId}`, {
        method: "POST", credentials: "include",
      });
      if (!res.ok) throw new Error();
      invalidateSessionCache();
      toast.success("Viewing as user — impersonation active.");
      navigate("/dashboard");
    } catch {
      toast.error("Failed to impersonate user.");
    }
  }

  async function handleConfirmedDelete() {
    const id = confirmId;
    setConfirmId(null);
    const res = await apiDelete(`/api/users/${id}`);
    if (res.error) {
      toast.error(res.error);
    } else {
      toast.success("User deleted.");
    }
    const updated = await apiGet("/api/users");
    setUsers(updated || []);
  }

  if (users === null) return <Loading />;

  return (
    <div style={styles.page}>
      <ConfirmModal
        isOpen={confirmId !== null}
        title="Delete user?"
        message="This will permanently remove the user and all their data."
        confirmLabel="Delete"
        onConfirm={handleConfirmedDelete}
        onCancel={() => setConfirmId(null)}
        danger
      />
      <h1 style={styles.title}>Users</h1>
      <p style={styles.subtitle}>Admin-only: manage all users.</p>

      {/* CREATE USER CARD */}
      <article className="admin-create-card" style={styles.createCard}>
        <form style={styles.form} onSubmit={handleCreate}>
          <input
            type="text"
            placeholder="Username"
            style={styles.input}
            value={form.username}
            onChange={(e) => setForm({ ...form, username: e.target.value })}
          />

          <input
            type="email"
            placeholder="Email"
            style={styles.input}
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />

          <input
            type="text"
            placeholder="YYYY-MM-DD hh:mm:ss"
            style={styles.input}
            value={form.created_at}
            onChange={(e) => setForm({ ...form, created_at: e.target.value })}
          />

          <button type="submit" style={styles.createButton}>
            Create User
          </button>
        </form>
      </article>

      {/* PAGINATION CONTROLS */}
      {users.length > PAGE_SIZE && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16, fontSize: "0.85rem", color: "rgba(255,255,255,0.6)" }}>
          <button
            disabled={page === 0}
            onClick={() => setPage((p) => p - 1)}
            style={{ ...styles.editButton, opacity: page === 0 ? 0.4 : 1 }}
          >← Prev</button>
          <span>Page {page + 1} / {Math.ceil(users.length / PAGE_SIZE)}</span>
          <button
            disabled={(page + 1) * PAGE_SIZE >= users.length}
            onClick={() => setPage((p) => p + 1)}
            style={{ ...styles.editButton, opacity: (page + 1) * PAGE_SIZE >= users.length ? 0.4 : 1 }}
          >Next →</button>
        </div>
      )}

      {/* USER CARDS */}
      <section style={styles.cardGrid}>
        {users.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((u) => (
          <article
            key={u.user_id}
            className="admin-user-card"
            style={styles.userCard}
          >
            <div>
              <div style={styles.username}>{u.username}</div>
              <div style={styles.userEmail}>{u.email}</div>
              <div style={styles.userDate}>Created: {u.created_at || "—"}</div>
            </div>

            <div style={styles.actions}>
              <button type="button" style={styles.editButton}>
                Edit
              </button>

              <button
                type="button"
                style={{ ...styles.editButton, background: "#c7d8ff", color: "#1e3a8a" }}
                onClick={() => handleImpersonate(u.user_id)}
                title="View dashboard as this user"
              >
                View as
              </button>

              <button
                type="button"
                style={styles.dangerButton}
                onClick={() => handleDelete(u.user_id)}
              >
                Delete
              </button>
            </div>
          </article>
        ))}
      </section>
    </div>
  );
}
