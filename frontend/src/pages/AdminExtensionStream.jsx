// src/pages/AdminExtensionStream.jsx
// T12 — Live SSE stream of page_visit events from all extension users

import { useEffect, useRef, useState } from "react";
import { Wifi } from "lucide-react";
import "./AdminExtensionStream.css";

function formatTs(ts) {
  if (!ts) return "—";
  try {
    return new Date(ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch { return ts; }
}

function parseDomain(details) {
  const m = (details || "").match(/Domain:\s*([^\s|]+)/);
  return m ? m[1] : "—";
}

function parseTrackerCount(details) {
  const m = (details || "").match(/Trackers:\s*([^|]+)/);
  if (!m) return 0;
  return m[1].split(",").filter(Boolean).length;
}

const MAX_BACKOFF = 8000;

export default function AdminExtensionStream() {
  const [events, setEvents] = useState([]);
  const [connected, setConnected] = useState(false);
  const [reconnectIn, setReconnectIn] = useState(null); // seconds remaining
  const esRef = useRef(null);
  const backoffRef = useRef(1000);
  const timerRef = useRef(null);
  const countdownRef = useRef(null);
  const listRef = useRef(null);

  function connect() {
    if (esRef.current) { esRef.current.close(); esRef.current = null; }

    const es = new EventSource("/api/admin/extension-stream", { withCredentials: true });
    esRef.current = es;

    es.onopen = () => {
      setConnected(true);
      setReconnectIn(null);
      backoffRef.current = 1000; // reset on success
    };

    es.onmessage = (e) => {
      try {
        const data = JSON.parse(e.data);
        if (data.connected) return;
        setEvents((prev) => [data, ...prev].slice(0, 200));
      } catch {
        // skip a message that is not JSON
      }
    };

    es.onerror = () => {
      setConnected(false);
      es.close();
      esRef.current = null;

      const delay = backoffRef.current;
      backoffRef.current = Math.min(backoffRef.current * 2, MAX_BACKOFF);

      let remaining = Math.ceil(delay / 1000);
      setReconnectIn(remaining);
      countdownRef.current = setInterval(() => {
        remaining -= 1;
        setReconnectIn(remaining > 0 ? remaining : null);
        if (remaining <= 0) clearInterval(countdownRef.current);
      }, 1000);

      timerRef.current = setTimeout(() => {
        clearInterval(countdownRef.current);
        connect();
      }, delay);
    };
  }

  useEffect(() => {
    connect();
    return () => {
      esRef.current?.close();
      clearTimeout(timerRef.current);
      clearInterval(countdownRef.current);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-scroll to top when new events arrive
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [events.length]);

  return (
    <div className="aes-page admin-page">
      <header className="admin-page-header">
        <div>
          <h1>Extension Live Stream</h1>
          <p>Real-time page visit events from all extension users across the network.</p>
        </div>
        <div className={`aes-conn-pill ${connected ? "aes-conn-pill--live" : "aes-conn-pill--off"}`}>
          <span className="aes-conn-dot" />
          {connected ? "Live" : reconnectIn ? `Reconnecting in ${reconnectIn}s…` : "Connecting…"}
        </div>
      </header>

      {events.length === 0 && connected && (
        <p className="aes-waiting">Waiting for events… visit a page with the extension installed.</p>
      )}

      <div className="aes-feed" ref={listRef}>
        {events.map((ev, i) => {
          const domain = parseDomain(ev.details);
          const trackers = parseTrackerCount(ev.details);
          return (
            <div key={`${ev.log_id}-${i}`} className="aes-row">
              <span className="aes-icon"><Wifi size={13} /></span>
              <span className="aes-time">{formatTs(ev.timestamp)}</span>
              <span className="aes-user">{ev.username || `uid:${ev.user_id}`}</span>
              <span className="aes-domain">{domain}</span>
              {trackers > 0 && (
                <span className="aes-trackers">{trackers} tracker{trackers !== 1 ? "s" : ""}</span>
              )}
            </div>
          );
        })}
      </div>

      {events.length > 0 && (
        <p className="aes-count">Showing {events.length} recent event{events.length !== 1 ? "s" : ""} (max 200)</p>
      )}
    </div>
  );
}
