// src/api/analyzeApp.js
import { fetchWithTimeout } from "./client";

export async function analyzeApp({ app_name, url, category }) {
  const res = await fetchWithTimeout("/api/analyze-app", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_name, url, category }),
  });

  if (!res.ok) {
    const error = await res.json().catch(() => ({}));
    throw new Error(error.error || "Failed to analyze app");
  }

  return res.json();
}
