// background.js — AssIstant Privacy Monitor Service Worker
// Detects trackers via webRequest, scores pages, syncs to AssIstant dashboard.

// ── State ──────────────────────────────────────────────────────────────────
// tabTrackers: Map<tabId, { domain, title, trackers: Set<trackerKey>, sent: bool }>
const tabState = new Map();
// Debounce timers per tab (setTimeout IDs)
const sendTimers = new Map();
// Cached server risk scores per domain (session-scoped)
const domainRiskCache = new Map();

let TRACKERS = [];  // Loaded from data/trackers.json
let trackerDomains = [];  // Flat list for fast lookup

// Chrome/Firefox compatibility shim
const _browser = (typeof browser !== 'undefined') ? browser : chrome;

// ── Fetch with timeout helper ─────────────────────────────────────────────────
async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

// ── Init ────────────────────────────────────────────────────────────────────
async function init() {
  const url = chrome.runtime.getURL('data/trackers.json');
  try {
    const resp = await fetchWithTimeout(url, {}, 5000);
    TRACKERS = await resp.json();
    trackerDomains = TRACKERS.map(t => t.domain);
  } catch (e) {
    // Silently fail — extension still works with empty tracker list
  }

  // Load custom trackers from dashboard (if configured)
  try {
    const { assistantUrl } = await chrome.storage.local.get('assistantUrl');
    if (assistantUrl) {
      const cr = await fetchWithTimeout(`${assistantUrl}/api/extension/custom-trackers`, {}, 8000);
      if (cr.ok) {
        const custom = await cr.json();
        if (Array.isArray(custom) && custom.length > 0) {
          TRACKERS = [...TRACKERS, ...custom];
          trackerDomains = TRACKERS.map(t => t.domain);
        }
      }
    }
  } catch (_) {}

  // Sync server-side blocklist on startup
  await syncServerBlocklist();

  // Keepalive alarm — prevents MV3 service worker from being terminated by the browser
  chrome.alarms.create('sw-keepalive', { periodInMinutes: 0.4 }); // ~25 s

  // Version check alarm
  chrome.alarms.create('version-check', { periodInMinutes: 1440 }); // daily
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'sw-keepalive') return; // just wakes the SW; no-op
    if (alarm.name === 'version-check') checkVersion();
  });
  checkVersion();
}

async function syncServerBlocklist() {
  const { apiKey, assistantUrl } = await chrome.storage.local.get(['apiKey', 'assistantUrl']);
  if (!apiKey || !assistantUrl) return;
  try {
    const resp = await fetchWithTimeout(`${assistantUrl}/api/extension/blocklist`, {
      headers: { 'X-Api-Key': apiKey },
    }, 8000);
    if (!resp.ok) return;
    const { domains = [] } = await resp.json();
    // Merge server blocklist into local storage (local additions are preserved)
    const { blocklist: local = [] } = await chrome.storage.local.get('blocklist');
    const merged = Array.from(new Set([...local, ...domains]));
    await chrome.storage.local.set({ blocklist: merged });
  } catch (_) {}
}

async function checkVersion() {
  const { assistantUrl } = await chrome.storage.local.get('assistantUrl');
  if (!assistantUrl) return;
  try {
    const resp = await fetchWithTimeout(`${assistantUrl}/api/extension/version`, {}, 8000);
    if (!resp.ok) return;
    const data = await resp.json();
    const currentVersion = chrome.runtime.getManifest().version;
    if (data.version && data.version !== currentVersion) {
      await chrome.storage.local.set({ updateAvailable: data.version });
    } else {
      await chrome.storage.local.remove('updateAvailable');
    }
  } catch (_) {}
}

init();

// ── Tracker matching ─────────────────────────────────────────────────────────
function matchTracker(url) {
  let hostname;
  try { hostname = new URL(url).hostname.toLowerCase(); }
  catch { return null; }

  for (const tracker of TRACKERS) {
    if (hostname === tracker.domain || hostname.endsWith('.' + tracker.domain)) {
      return tracker;
    }
  }
  return null;
}

// ── Local risk scoring ────────────────────────────────────────────────────────
const CATEGORY_WEIGHTS = {
  fingerprinting: 30,
  session_replay: 22,
  advertising: 18,
  social: 12,
  analytics: 10,
};

function computeLocalRisk(trackerList) {
  if (!trackerList || trackerList.length === 0) return { score: 5, level: 'low' };

  let score = 0;
  const seen = new Set();
  for (const t of trackerList) {
    if (!seen.has(t.domain)) {
      seen.add(t.domain);
      score += CATEGORY_WEIGHTS[t.category] ?? 10;
    }
  }
  score = Math.min(100, score);
  const level = score >= 70 ? 'high' : score >= 40 ? 'medium' : 'low';
  return { score, level };
}

// ── Badge helper ─────────────────────────────────────────────────────────────
function updateBadge(tabId, level, trackerCount) {
  const colors = { high: '#ff5c7a', medium: '#ffa24c', low: '#22c55e', unknown: '#888888' };
  const color = colors[level] || colors.unknown;
  const text = trackerCount > 0 ? String(trackerCount) : '';

  chrome.action.setBadgeBackgroundColor({ color, tabId });
  chrome.action.setBadgeText({ text, tabId });
}

// ── webRequest listener ────────────────────────────────────────────────────────
chrome.webRequest.onCompleted.addListener(
  (details) => {
    if (details.tabId < 0) return;  // Background request

    const tracker = matchTracker(details.url);
    if (!tracker) return;

    const state = tabState.get(details.tabId);
    if (!state) return;

    const key = tracker.domain;
    if (!state.trackers.has(key)) {
      state.trackers.set(key, tracker);
      const trackerList = Array.from(state.trackers.values());
      const { score, level } = computeLocalRisk(trackerList);
      state.localScore = score;
      state.localLevel = level;
      updateBadge(details.tabId, level, trackerList.length);
    }
  },
  { urls: ['<all_urls>'] }
);

// ── Tab navigation listener ────────────────────────────────────────────────────
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'loading') return;
  if (!tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('chrome-extension://')) return;

  let hostname;
  try { hostname = new URL(tab.url).hostname; }
  catch { return; }

  // Reset state for this tab
  tabState.set(tabId, {
    domain: hostname,
    url: tab.url,
    title: tab.title || hostname,
    trackers: new Map(),   // domain → tracker object
    localScore: 0,
    localLevel: 'low',
    sent: false,
  });

  // Clear any pending send for this tab
  if (sendTimers.has(tabId)) {
    clearTimeout(sendTimers.get(tabId));
    sendTimers.delete(tabId);
  }

  // Reset badge
  updateBadge(tabId, 'unknown', 0);
});

// When a tab finishes loading, wait 4s then send to AssIstant
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return;
  if (!tab.url || tab.url.startsWith('chrome://')) return;

  const state = tabState.get(tabId);
  if (!state || state.sent) return;

  // Debounce: cancel previous timer and reset
  if (sendTimers.has(tabId)) clearTimeout(sendTimers.get(tabId));

  const timer = setTimeout(() => {
    sendEventToAssistant(tabId, tab.title || state.domain);
    sendTimers.delete(tabId);
  }, 4000);

  sendTimers.set(tabId, timer);
});

// Clean up when tab closes
chrome.tabs.onRemoved.addListener((tabId) => {
  tabState.delete(tabId);
  if (sendTimers.has(tabId)) {
    clearTimeout(sendTimers.get(tabId));
    sendTimers.delete(tabId);
  }
});

// ── Send event to AssIstant ──────────────────────────────────────────────────
async function sendEventToAssistant(tabId, pageTitle) {
  const state = tabState.get(tabId);
  if (!state || state.sent) return;

  const { apiKey, assistantUrl, blocklist = [], pausedUntil, autoSync } = await chrome.storage.local.get([
    'apiKey', 'assistantUrl', 'blocklist', 'pausedUntil', 'autoSync'
  ]);

  if (!apiKey || !assistantUrl) return;  // Not configured
  if (autoSync === false) return;  // Monitoring disabled in options

  // Skip if paused
  if (pausedUntil && Date.now() < pausedUntil) return;

  // Skip if domain is in blocklist
  if (blocklist.some(b => state.domain.includes(b))) return;

  state.sent = true;

  // Store visit in per-domain ring-buffer (last 30) for popup sparkline
  const histKey = `domainHistory_${state.domain}`;
  const { [histKey]: existingHist = [] } = await chrome.storage.local.get(histKey);
  const entry = { ts: Date.now(), score: state.localScore ?? 0, trackers: state.trackers.size };
  const updatedHist = [...existingHist.slice(-29), entry];
  await chrome.storage.local.set({ [histKey]: updatedHist });

  const trackerList = Array.from(state.trackers.values());
  const payload = {
    domain: state.domain,
    page_title: pageTitle || state.domain,
    trackers: trackerList.map(t => ({ name: t.name, category: t.category, domain: t.domain })),
    local_score: state.localScore,
    timestamp: new Date().toISOString(),
  };

  // Check if currently rate-limited
  const { rateLimitedUntil } = await chrome.storage.local.get('rateLimitedUntil');
  if (rateLimitedUntil && Date.now() < rateLimitedUntil) {
    console.warn('[AssIstant] Rate limited — skipping send until', new Date(rateLimitedUntil).toISOString());
    return;
  }

  try {
    const resp = await fetchWithTimeout(`${assistantUrl}/api/extension/event`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Api-Key': apiKey,
      },
      body: JSON.stringify(payload),
    }, 10000);

    if (resp.status === 429) {
      // Rate limited — back off for 60 seconds, store flag for popup
      const retryAfter = parseInt(resp.headers.get('Retry-After') || '60', 10);
      const until = Date.now() + retryAfter * 1000;
      await chrome.storage.local.set({ rateLimited: true, rateLimitedUntil: until });
      console.warn(`[AssIstant] Rate limited — backing off for ${retryAfter}s`);
      // Schedule auto-clear
      setTimeout(async () => {
        await chrome.storage.local.remove(['rateLimited', 'rateLimitedUntil']);
        state.sent = false; // allow retry on next navigation
      }, retryAfter * 1000);
      return;
    }

    // Clear rate limit flag on successful response
    await chrome.storage.local.remove(['rateLimited', 'rateLimitedUntil']);

    if (!resp.ok) return;

    const result = await resp.json();
    state.serverScore = result.risk_score;
    state.serverLevel = result.risk_level;
    state.message = result.message;
    state.flagged = result.flagged;
    state.breakdown = result.breakdown || [];

    // Update badge with server score
    const finalLevel = result.risk_level || state.localLevel;
    updateBadge(tabId, finalLevel, trackerList.length);

    // Cache domain risk
    domainRiskCache.set(state.domain, {
      score: result.risk_score,
      level: result.risk_level,
      trackers: trackerList.length,
      message: result.message,
    });

    // Notify if high-risk
    if (result.risk_level === 'high' && result.flagged) {
      const { notifyHighRisk = true } = await chrome.storage.local.get('notifyHighRisk');
      if (notifyHighRisk) {
        chrome.notifications.create({
          type: 'basic',
          iconUrl: 'icons/icon48.png',
          title: 'AssIstant: High Risk Detected',
          message: result.message || `${state.domain} scored ${result.risk_score}/100`,
          priority: 1,
        });
      }

      // Track high-risk count per domain for auto-blocklist suggestion
      const { highRiskCounts = {} } = await chrome.storage.local.get('highRiskCounts');
      highRiskCounts[state.domain] = (highRiskCounts[state.domain] || 0) + 1;
      await chrome.storage.local.set({ highRiskCounts });
      state.highRiskCount = highRiskCounts[state.domain];
    }
  } catch (e) {
    // Network error — log locally, don't retry
    console.warn('[AssIstant] Failed to send event:', e.message);
  }
}

// ── Content script signal handler ────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type === 'PAGE_SIGNALS' && sender.tab) {
    const tabId = sender.tab.id;
    const state = tabState.get(tabId);
    if (state) {
      state.signals = msg.signals || [];
      // Fingerprinting signals bump local score
      if (msg.signals.includes('canvasFingerprint') || msg.signals.includes('audioFingerprint')) {
        state.localScore = Math.min(100, state.localScore + 15);
        if (state.localScore >= 70) state.localLevel = 'high';
        else if (state.localScore >= 40) state.localLevel = 'medium';
        updateBadge(tabId, state.localLevel, Array.from(state.trackers.values()).length);
      }
    }
  }
});

// ── Message handler (popup ↔ background) ──────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'GET_TAB_STATE') {
    chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
      if (!tab) { sendResponse(null); return; }
      const state = tabState.get(tab.id);
      if (!state) { sendResponse({ domain: new URL(tab.url || 'about:blank').hostname || tab.url, trackers: [], localScore: 0, localLevel: 'low' }); return; }
      // Fetch persisted data for this domain
      chrome.storage.local.get(['highRiskCounts', 'pausedUntil', 'updateAvailable', 'rateLimited', 'rateLimitedUntil'], (stored) => {
        const highRiskCounts = stored.highRiskCounts || {};
        const paused = stored.pausedUntil && Date.now() < stored.pausedUntil;
        const rateLimited = !!(stored.rateLimited && stored.rateLimitedUntil && Date.now() < stored.rateLimitedUntil);
        sendResponse({
          domain: state.domain,
          trackers: Array.from(state.trackers.values()),
          localScore: state.localScore,
          localLevel: state.localLevel,
          serverScore: state.serverScore,
          serverLevel: state.serverLevel,
          message: state.message,
          flagged: state.flagged,
          sent: state.sent,
          signals: state.signals || [],
          breakdown: state.breakdown || [],
          highRiskCount: highRiskCounts[state.domain] || 0,
          paused,
          pausedUntil: stored.pausedUntil || null,
          updateAvailable: stored.updateAvailable || null,
          rateLimited,
        });
      });
    });
    return true;  // async
  }

  if (msg.type === 'FORCE_SEND') {
    chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
      if (!tab) { sendResponse({ ok: false }); return; }
      const state = tabState.get(tab.id);
      if (state) state.sent = false;  // allow re-send
      sendEventToAssistant(tab.id, tab.title).then(() => sendResponse({ ok: true }));
    });
    return true;
  }

  if (msg.type === 'GET_DOMAIN_RISK') {
    const cached = domainRiskCache.get(msg.domain);
    sendResponse(cached || null);
    return false;
  }
});
