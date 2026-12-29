import usePageTitle from "../hooks/usePageTitle.js";
// src/pages/PrivacyChat.jsx
import { useState, useRef, useEffect, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import ReactMarkdown from "react-markdown";
import toast from "react-hot-toast";
import { Send, Sparkles, RefreshCcw, Copy, Check, Download } from "lucide-react";
import { apiGet } from "../api/client";
import "./PrivacyChat.css";

function fetchWithTimeout(url, options = {}, ms = 10000) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), ms);
  return fetch(url, { ...options, signal: ctrl.signal }).finally(() => clearTimeout(id));
}

const SUGGESTED_PROMPTS = [
  "Is TikTok safe to use? What data does it collect?",
  "How can I stop apps from tracking my location?",
  "What is end-to-end encryption and why does it matter?",
  "How do I read a privacy policy without falling asleep?",
  "What's the difference between GDPR and CCPA?",
  "Which messaging apps are the most private?",
];

function CopyButton({ text }) {
  const [copied, setCopied] = useState(false);
  function handleCopy() {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  }
  return (
    <button className="chat-copy-btn" onClick={handleCopy} title="Copy message" aria-label="Copy message" aria-pressed={copied}>
      {copied ? <Check size={12} /> : <Copy size={12} />}
    </button>
  );
}

function relativeTime(ts) {
  if (!ts) return "";
  const diff = Date.now() - ts;
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function ChatBubble({ msg }) {
  const isUser = msg.role === "user";
  return (
    <div className={`chat-bubble-row ${isUser ? "chat-bubble-row--user" : "chat-bubble-row--assistant"}`}>
      {!isUser && (
        <div className="chat-avatar">
          <Sparkles size={14} />
        </div>
      )}
      <div className={`chat-bubble-wrap ${isUser ? "chat-bubble-wrap--user" : ""}`}>
        <div className={`chat-bubble ${isUser ? "chat-bubble--user" : "chat-bubble--assistant"}`}>
          {isUser ? (
            msg.content
          ) : (
            <ReactMarkdown
              components={{
                p: ({ children }) => <p className="md-p">{children}</p>,
                ul: ({ children }) => <ul className="md-ul">{children}</ul>,
                ol: ({ children }) => <ol className="md-ol">{children}</ol>,
                li: ({ children }) => <li className="md-li">{children}</li>,
                strong: ({ children }) => <strong className="md-strong">{children}</strong>,
                code: ({ inline, children }) =>
                  inline
                    ? <code className="md-code-inline">{children}</code>
                    : <pre className="md-code-block"><code>{children}</code></pre>,
                a: ({ href, children }) => (
                  <a href={href} className="md-link" target="_blank" rel="noopener noreferrer">{children}</a>
                ),
              }}
            >
              {msg.content}
            </ReactMarkdown>
          )}
        </div>
        {msg.content && <CopyButton text={msg.content} />}
        {msg.timestamp && <span className="chat-bubble-time">{relativeTime(msg.timestamp)}</span>}
      </div>
    </div>
  );
}

function TypingIndicator() {
  return (
    <div className="chat-bubble-row chat-bubble-row--assistant">
      <div className="chat-avatar">
        <Sparkles size={14} />
      </div>
      <div className="chat-bubble chat-bubble--assistant chat-bubble--typing">
        <span className="typing-dot" />
        <span className="typing-dot" />
        <span className="typing-dot" />
      </div>
    </div>
  );
}

async function persistMessage(role, content) {
  try {
    await fetchWithTimeout("/api/chat/history", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role, content }),
    }, 8000);
  } catch {
    // non-blocking — history save failures don't affect the user
  }
}

function buildTrackerIntro(trackersParam) {
  if (!trackersParam) return null;
  // Format: "fingerprinting:2,advertising:1"
  const parts = trackersParam.split(",").filter(Boolean);
  if (parts.length === 0) return null;
  const items = parts.map((p) => {
    const [cat, cnt] = p.split(":");
    return `${cat.replace(/_/g, " ")} (${cnt || 1})`;
  });
  return `I just visited a page that detected the following tracker categories: ${items.join(", ")}. What does this mean for my privacy and what can I do about it?`;
}

export default function PrivacyChat() {
  usePageTitle("Privacy Chat");
  const [searchParams] = useSearchParams();
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState(searchParams.get("context") || "");
  const [streaming, setStreaming] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [rateLimitSecs, setRateLimitSecs] = useState(0); // countdown seconds
  const bottomRef = useRef(null);
  const inputRef = useRef(null);
  const abortRef = useRef(null);
  const autoSentRef = useRef(false);
  const rateLimitTimer = useRef(null);

  // Rate-limit countdown tick
  useEffect(() => {
    if (rateLimitSecs <= 0) return;
    rateLimitTimer.current = setTimeout(() => setRateLimitSecs((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(rateLimitTimer.current);
  }, [rateLimitSecs]);

  // Load persisted history on mount
  useEffect(() => {
    apiGet("/api/chat/history")
      .then((rows) => {
        if (rows && rows.length > 0) {
          setMessages(rows.map((r) => ({ role: r.role, content: r.content })));
        }
      })
      .catch(() => {})
      .finally(() => setHistoryLoaded(true));
  }, []);

  // Auto-send context from extension popup (?trackers= or ?domain= param)
  useEffect(() => {
    if (!historyLoaded || autoSentRef.current) return;
    const trackersParam = searchParams.get("trackers");
    const domainParam = searchParams.get("domain");

    let intro = buildTrackerIntro(trackersParam);

    if (!intro && domainParam) {
      intro = `I just visited ${domainParam}. Can you tell me what this site is known for in terms of privacy, what trackers or data practices it uses, and whether I should be concerned?`;
    }

    if (intro) {
      autoSentRef.current = true;
      sendMessage(intro);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyLoaded]);

  // Auto-scroll when messages change
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Auto-resize textarea
  const handleInputChange = useCallback((e) => {
    const el = e.target;
    setInput(el.value);
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 160) + "px";
  }, []);

  useEffect(() => {
    if (!input && inputRef.current) {
      inputRef.current.style.height = "auto";
    }
  }, [input]);

  async function sendMessage(text) {
    const userText = (text || input).trim();
    if (!userText || streaming) return;

    setInput("");
    if (inputRef.current) inputRef.current.style.height = "auto";

    const newMessages = [...messages, { role: "user", content: userText, timestamp: Date.now() }];
    setMessages(newMessages);
    setStreaming(true);

    // Persist user message
    persistMessage("user", userText);

    // Add empty assistant bubble — filled by stream
    const assistantTs = Date.now();
    setMessages((prev) => [...prev, { role: "assistant", content: "", timestamp: assistantTs }]);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: newMessages, stream: true }),
        signal: controller.signal,
      });

      if (!res.ok) {
        if (res.status === 429) {
          const retryAfter = parseInt(res.headers.get("Retry-After") || "60", 10);
          setRateLimitSecs(retryAfter);
          setMessages((prev) => prev.slice(0, -1));
          return;
        }
        const errJson = await res.json().catch(() => ({}));
        const msg = errJson.error || `Error ${res.status}`;
        setMessages((prev) => prev.slice(0, -1));
        toast.error(msg);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let fullReply = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop();

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const raw = line.slice(6).trim();
          if (raw === "[DONE]") break;

          try {
            const parsed = JSON.parse(raw);
            if (parsed.error) {
              toast.error(parsed.error);
              setMessages((prev) => prev.slice(0, -1));
              return;
            }
            if (parsed.delta) {
              fullReply += parsed.delta;
              setMessages((prev) => {
                const updated = [...prev];
                updated[updated.length - 1] = {
                  ...updated[updated.length - 1],
                  content: fullReply,
                };
                return updated;
              });
            }
          } catch {
            // malformed SSE chunk
          }
        }
      }

      // Persist completed assistant reply
      if (fullReply) {
        persistMessage("assistant", fullReply);
      }

    } catch (err) {
      if (err.name === "AbortError") return;
      setMessages((prev) => prev.slice(0, -1));
      toast.error("Could not reach chat service. Is the backend running?");
    } finally {
      setStreaming(false);
      abortRef.current = null;
      inputRef.current?.focus();
    }
  }

  function handleKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  }

  function handleExport() {
    if (messages.length === 0) return;
    const lines = messages.map((m) => {
      const role = m.role === "user" ? "**You**" : "**Privacy Advisor**";
      return `${role}\n\n${m.content}`;
    });
    const md = `# Privacy Advisor Conversation\n_Exported ${new Date().toLocaleString()}_\n\n---\n\n${lines.join("\n\n---\n\n")}`;
    const blob = new Blob([md], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `privacy-chat-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleReset() {
    if (abortRef.current) abortRef.current.abort();
    try {
      await fetchWithTimeout("/api/chat/history/clear", {
        method: "DELETE",
        credentials: "include",
      }, 8000);
    } catch {
      // ignore
    }
    setMessages([]);
    setInput("");
    setStreaming(false);
    inputRef.current?.focus();
  }

  // Don't flash the empty state while history is loading
  const isEmpty = historyLoaded && messages.length === 0;
  const showSkeleton = !historyLoaded;

  return (
    <div className="privacy-chat-page">
      <header className="chat-header">
        <div className="chat-header-left">
          <div className="chat-header-icon">
            <Sparkles size={18} />
          </div>
          <div>
            <h1 className="chat-header-title">Privacy Advisor</h1>
            <p className="chat-header-sub">Ask anything about digital privacy, apps, and data protection.</p>
          </div>
        </div>
        {messages.length > 0 && (
          <div style={{ display: "flex", gap: 8 }}>
            <button className="chat-reset-btn" onClick={handleExport} title="Export conversation as Markdown">
              <Download size={15} />
              <span>Export</span>
            </button>
            <button className="chat-reset-btn" onClick={handleReset} title="Clear conversation">
              <RefreshCcw size={15} />
              <span>New chat</span>
            </button>
          </div>
        )}
      </header>

      <div className="chat-body">
        {showSkeleton ? (
          <div className="chat-skeleton">
            <div className="chat-skel-line chat-skel-line--assistant" />
            <div className="chat-skel-line chat-skel-line--user" />
            <div className="chat-skel-line chat-skel-line--assistant chat-skel-line--short" />
          </div>
        ) : isEmpty ? (
          <div className="chat-empty">
            <div className="chat-empty-icon">
              <Sparkles size={32} />
            </div>
            <p className="chat-empty-title">How can I help with your privacy?</p>
            <p className="chat-empty-sub">
              Ask about app data practices, privacy tools, regulations, or how to protect your digital life.
            </p>
            <div className="chat-suggestions">
              {SUGGESTED_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  className="chat-suggestion-pill"
                  onClick={() => sendMessage(prompt)}
                  disabled={streaming}
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="chat-messages">
            {messages.map((msg, i) => {
              if (msg.role === "assistant" && msg.content === "" && streaming) {
                return <TypingIndicator key={i} />;
              }
              return <ChatBubble key={i} msg={msg} />;
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {rateLimitSecs > 0 && (
        <div className="chat-rate-limit-banner">
          Rate limit reached — try again in <strong>{rateLimitSecs}s</strong>
        </div>
      )}

      <div className="chat-input-bar">
        <textarea
          ref={inputRef}
          className="chat-input"
          placeholder="Ask about privacy… (Shift+Enter for new line)"
          value={input}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          rows={1}
          disabled={streaming || rateLimitSecs > 0}
        />
        <button
          className="chat-send-btn"
          onClick={() => sendMessage()}
          disabled={!input.trim() || streaming || rateLimitSecs > 0}
          aria-label="Send message"
        >
          <Send size={17} />
        </button>
      </div>
    </div>
  );
}
