// src/api/client.js

// In dev, relative URLs flow through Vite's proxy to Flask.
// In production, VITE_API_URL points at the deployed backend.
const API_BASE = import.meta.env.VITE_API_URL ?? "";

const DEFAULT_TIMEOUT_MS = 15000;

export function fetchWithTimeout(url, options = {}, ms = DEFAULT_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), ms);
  return fetch(url, { ...options, signal: ctrl.signal }).finally(() => clearTimeout(id));
}

// The server explains problems in an "error" field. Show that, not the raw response.
async function requestError(res) {
  const body = await res.json().catch(() => null);
  const err = new Error(body?.error || `The server did not respond properly (${res.status}). Try again.`);
  err.status = res.status;
  return err;
}

export async function apiGet(path, ms = DEFAULT_TIMEOUT_MS) {
  const res = await fetchWithTimeout(`${API_BASE}${path}`, {
    credentials: "include",
  }, ms);

  if (!res.ok) throw await requestError(res);

  return res.json();
}

export async function apiPost(path, body, ms = DEFAULT_TIMEOUT_MS) {
  const res = await fetchWithTimeout(`${API_BASE}${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }, ms);

  if (!res.ok) throw await requestError(res);

  return res.json();
}
export async function apiDelete(path, body = undefined, ms = DEFAULT_TIMEOUT_MS) {
  const hasBody = body !== undefined;
  const res = await fetchWithTimeout(`${API_BASE}${path}`, {
    method: "DELETE",
    credentials: "include",
    ...(hasBody ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  }, ms);

  if (!res.ok) throw await requestError(res);

  // 204 No Content — backend returns empty body on successful delete
  if (res.status === 204) return null;
  return res.json();
}
export async function apiPut(path, body, ms = DEFAULT_TIMEOUT_MS) {
  const res = await fetchWithTimeout(`${API_BASE}${path}`, {
    method: "PUT",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }, ms);

  if (!res.ok) throw await requestError(res);

  return res.json();
}
