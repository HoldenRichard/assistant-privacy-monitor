// One shared request for the assistant summary. The server allows 6 a minute, and with a
// Claude key each one costs money, so parts of a page that need it at once share an answer.
import { apiGet } from "./client";

const KEEP_MS = 30_000;
let pending = null;
let askedAt = 0;

// Registered on import, so it runs before any component's own listener asks again.
window.addEventListener("risk-updated", () => { pending = null; });

export function getSummary() {
  if (!pending || Date.now() - askedAt > KEEP_MS) {
    askedAt = Date.now();
    // 45s: Claude can take 10-30s on the first call
    const request = apiGet("/api/assistant/summary", 45000);
    pending = request;
    request.catch(() => { if (pending === request) pending = null; });
  }
  return pending;
}
