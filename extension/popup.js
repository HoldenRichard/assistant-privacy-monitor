// popup.js — AssIstant Privacy Monitor Popup Logic
// Chrome/Firefox compat
const _browser = (typeof browser !== 'undefined') ? browser : chrome;

const CIRCUMFERENCE = 2 * Math.PI * 30; // radius=30 on the SVG ring

// ── Fetch with timeout ────────────────────────────────────────────────────────
async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function el(id) { return document.getElementById(id); }

function levelClass(level) {
  if (level === 'high') return 'high';
  if (level === 'medium') return 'medium';
  if (level === 'low') return 'low';
  return 'unknown';
}

function categoryLabel(cat) {
  const map = {
    analytics: 'Analytics',
    advertising: 'Advertising',
    session_replay: 'Session Replay',
    fingerprinting: 'Fingerprinting',
    social: 'Social',
  };
  return map[cat] || cat;
}

function signalLabel(key) {
  const map = {
    canvasFingerprint: 'Canvas FP',
    audioFingerprint: 'Audio FP',
    webRTCLeak: 'WebRTC Leak',
    batteryAPI: 'Battery API',
    geolocationRequest: 'Geolocation',
    notificationRequest: 'Notifications',
    cameraRequest: 'Camera',
    micRequest: 'Microphone',
    storageAbuse: 'Storage Abuse',
  };
  return map[key] || key;
}

// ── Sparkline ─────────────────────────────────────────────────────────────────
// ── Score breakdown ───────────────────────────────────────────────────────────
function buildBreakdown(breakdown, signals) {
  const rows = [];

  // Server-side tracker categories
  for (const b of (breakdown || [])) {
    const pct = Math.min(100, Math.round(b.points));
    rows.push({ label: b.label, sub: `${b.trackers} tracker${b.trackers !== 1 ? 's' : ''}`, points: b.points, pct });
  }

  // Client-side signal contributions
  if (signals && signals.length > 0) {
    const sigPts = signals.includes('canvasFingerprint') || signals.includes('audioFingerprint') ? 15 : 5;
    rows.push({ label: 'Browser Signals', sub: `${signals.length} signal${signals.length !== 1 ? 's' : ''}`, points: sigPts, pct: Math.min(100, sigPts) });
  }

  if (rows.length === 0) return '';

  const bars = rows.map(r => `
    <div class="breakdown-row">
      <div class="breakdown-row-meta">
        <span class="breakdown-label">${escHtml(r.label)}</span>
        <span class="breakdown-sub">${escHtml(r.sub)}</span>
        <span class="breakdown-pts">+${r.points}</span>
      </div>
      <div class="breakdown-bar-track">
        <div class="breakdown-bar-fill" style="width:${r.pct}%"></div>
      </div>
    </div>
  `).join('');

  return `
    <details class="popup-breakdown">
      <summary class="popup-breakdown-toggle">Score breakdown ▸</summary>
      <div class="popup-breakdown-body">
        ${bars}
        <p class="breakdown-note">Server score weighted 70% tracker risk + 30% local detection.</p>
      </div>
    </details>
  `;
}

function buildSparkline(history) {
  if (!history || history.length < 2) return '';
  const scores = history.map(h => h.score);
  const min = Math.min(...scores);
  const max = Math.max(...scores);
  const range = max - min || 1;
  const W = 80, H = 24, PAD = 2;
  const pts = scores.map((s, i) => {
    const x = PAD + (i / (scores.length - 1)) * (W - PAD * 2);
    const y = PAD + (1 - (s - min) / range) * (H - PAD * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  const last = scores[scores.length - 1];
  const color = last >= 70 ? '#ff5c7a' : last >= 40 ? '#ffa24c' : '#22c55e';
  return `<svg class="popup-sparkline" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

// ── Unconfigured state ────────────────────────────────────────────────────────
function renderUnconfigured() {
  el('main').innerHTML = `
    <div class="popup-unconfigured">
      <div class="popup-unconfigured-icon">🔒</div>
      <h2>Setup Required</h2>
      <p>Connect to your AssIstant dashboard to start real-time privacy monitoring.</p>
      <button class="popup-setup-btn" id="open-options">Open Settings</button>
    </div>
  `;
  document.getElementById('open-options').addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });
}

// ── Main render ───────────────────────────────────────────────────────────────
async function renderState(state) {
  const score = state.serverScore ?? state.localScore ?? 0;
  const level = state.serverLevel || state.localLevel || 'unknown';
  const trackers  = state.trackers  || [];
  const signals   = state.signals   || [];
  const breakdown = state.breakdown || [];
  const sent      = state.sent;
  const message  = state.message || defaultMessage(level, trackers.length);
  const lc       = levelClass(level);
  const offset   = CIRCUMFERENCE - (score / 100) * CIRCUMFERENCE;

  // Score ring SVG
  const ringHTML = `
    <svg class="score-ring" width="72" height="72" viewBox="0 0 72 72">
      <circle class="score-ring-track" cx="36" cy="36" r="30"/>
      <circle
        class="score-ring-fill ${lc}"
        cx="36" cy="36" r="30"
        stroke-dasharray="${CIRCUMFERENCE}"
        stroke-dashoffset="${offset}"
      />
    </svg>
    <div class="score-label">
      <span class="score-num">${Math.round(score)}</span>
      <span class="score-max">/100</span>
    </div>
  `;

  // Tracker list HTML
  let trackerListHTML;
  if (trackers.length === 0) {
    trackerListHTML = `<p class="no-trackers">No trackers detected</p>`;
  } else {
    const items = trackers.slice(0, 12).map(t => `
      <li class="tracker-item">
        <span class="tracker-dot ${t.category}"></span>
        <span class="tracker-name">${escHtml(t.name || t.domain)}</span>
        <span class="tracker-cat">${escHtml(categoryLabel(t.category))}</span>
      </li>
    `).join('');
    const more = trackers.length > 12 ? `<li class="no-trackers">+${trackers.length - 12} more</li>` : '';
    trackerListHTML = `<ul class="tracker-list">${items}${more}</ul>`;
  }

  // Signals
  const signalsHTML = signals.length > 0 ? `
    <div class="popup-signals">
      ${signals.map(s => `<span class="signal-chip">${escHtml(signalLabel(s))}</span>`).join('')}
    </div>
  ` : '';

  // Sent status
  const sentIcon = sent ? 'sent' : 'pending';
  const sentText = sent ? 'Synced with dashboard' : 'Waiting to sync…';

  // Update available banner (inserted into main before content)
  const updateBanner = state.updateAvailable
    ? `<div class="popup-update-banner">Update v${escHtml(state.updateAvailable)} available — reload extension in chrome://extensions</div>`
    : '';

  // Paused indicator
  const pausedBanner = state.paused
    ? `<div class="popup-paused-banner">Monitoring paused — <button id="btn-resume-inline">Resume</button></div>`
    : '';

  // Rate-limited indicator
  const rateLimitBanner = state.rateLimited
    ? `<div class="popup-rate-limit-banner">Rate limited — syncing will resume automatically.</div>`
    : '';

  el('main').innerHTML = `
    ${updateBanner}
    ${pausedBanner}
    ${rateLimitBanner}
    <div class="popup-score-section">
      <div class="score-ring-wrap">${ringHTML}</div>
      <div class="score-meta">
        <span class="score-level ${lc}">${level}</span>
        <p class="score-message">${escHtml(message)}</p>
      </div>
    </div>

    <div class="popup-stats">
      <div class="stat-cell">
        <span class="stat-num">${trackers.length}</span>
        <span class="stat-label">Trackers</span>
      </div>
      <div class="stat-cell">
        <span class="stat-num">${countCategory(trackers, 'fingerprinting')}</span>
        <span class="stat-label">Fingerprint</span>
      </div>
      <div class="stat-cell">
        <span class="stat-num">${countCategory(trackers, 'session_replay')}</span>
        <span class="stat-label">Session<br>Replay</span>
      </div>
      <div class="stat-cell">
        <span class="stat-num">${signals.length}</span>
        <span class="stat-label">Signals</span>
      </div>
      <div class="stat-cell" id="stat-blocked-wrap" style="display:none">
        <span class="stat-num" id="stat-blocked">0</span>
        <span class="stat-label">Blocked</span>
      </div>
    </div>

    ${signalsHTML}

    <div class="popup-trackers">
      <div class="popup-trackers-title">Detected Trackers</div>
      ${trackerListHTML}
    </div>

    <div class="popup-sent-status">
      <span class="status-dot ${sentIcon}"></span>
      <span>${sentText}</span>
      <span style="flex:1"></span>
      <button class="popup-block-btn" id="btn-block-domain" title="Block this domain from monitoring">🚫</button>
      <button class="popup-pause-btn" id="btn-pause" title="${state.paused ? 'Monitoring paused' : 'Pause monitoring'}">
        ${state.paused ? '▶' : '⏸'}
      </button>
    </div>

    <div id="popup-domain-sparkline" style="display:none"></div>
    <div id="popup-sparkline-row"></div>

    ${buildBreakdown(breakdown, signals)}

    <div class="popup-footer">
      <button class="popup-btn popup-btn-secondary" id="btn-dashboard" title="Open dashboard">Dashboard</button>
      <button class="popup-btn popup-btn-secondary" id="btn-history" title="See all visits for this domain">History</button>
      <button class="popup-btn popup-btn-secondary" id="btn-chat" title="Ask Privacy Chat about this page">Chat</button>
      <button class="popup-btn popup-btn-primary" id="btn-rescan" ${sent ? '' : 'disabled'}>Rescan</button>
    </div>
  `;

  // Blocklist suggestion banner
  const { assistantUrl } = await chrome.storage.local.get('assistantUrl');
  if (state.highRiskCount >= 3) {
    const banner = document.createElement('div');
    banner.className = 'popup-blocklist-banner';
    banner.innerHTML = `
      <p>This domain has been flagged high-risk <strong>${state.highRiskCount}</strong> times.</p>
      <div class="popup-banner-actions">
        <button id="btn-add-blocklist">Add to ignore list</button>
        <button id="btn-dismiss-banner">Dismiss</button>
      </div>
    `;
    el('main').insertBefore(banner, el('main').querySelector('.popup-footer'));

    document.getElementById('btn-add-blocklist').addEventListener('click', async () => {
      const { blocklist = [], apiKey: ak, assistantUrl: au } = await chrome.storage.local.get(['blocklist', 'apiKey', 'assistantUrl']);
      if (!blocklist.includes(state.domain)) {
        blocklist.push(state.domain);
        await chrome.storage.local.set({ blocklist });
      }
      // Sync to server
      if (ak && au) {
        fetchWithTimeout(`${au}/api/extension/blocklist`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Api-Key': ak },
          body: JSON.stringify({ domain: state.domain }),
        }, 5000).catch((e) => { console.warn('[AssIstant] blocklist sync failed:', e.message); });
      }
      // Reset high-risk count for this domain
      const { highRiskCounts = {} } = await chrome.storage.local.get('highRiskCounts');
      delete highRiskCounts[state.domain];
      await chrome.storage.local.set({ highRiskCounts });
      banner.innerHTML = `<p style="color:var(--low)">Added to ignore list. No more syncs for ${escHtml(state.domain)}.</p>`;
    });

    document.getElementById('btn-dismiss-banner').addEventListener('click', () => {
      banner.remove();
    });
  }

  // Footer buttons
  document.getElementById('btn-dashboard').addEventListener('click', async () => {
    if (assistantUrl) {
      chrome.tabs.create({ url: assistantUrl + '/dashboard' });
    } else {
      chrome.runtime.openOptionsPage();
    }
    window.close();
  });

  document.getElementById('btn-rescan').addEventListener('click', async () => {
    document.getElementById('btn-rescan').disabled = true;
    await chrome.runtime.sendMessage({ type: 'FORCE_SEND' });
    window.close();
  });

  document.getElementById('btn-chat').addEventListener('click', async () => {
    if (assistantUrl) {
      // Build tracker breakdown string: "fingerprinting:2,advertising:1"
      const trackers = state.trackers || [];
      const catCounts = {};
      for (const t of trackers) { catCounts[t.category] = (catCounts[t.category] || 0) + 1; }
      const trackersParam = Object.entries(catCounts).map(([k, v]) => `${k}:${v}`).join(',');
      const url = trackersParam
        ? `${assistantUrl}/chat?domain=${encodeURIComponent(state.domain)}&trackers=${encodeURIComponent(trackersParam)}`
        : `${assistantUrl}/chat?context=${encodeURIComponent(`I just visited ${state.domain} which scored ${Math.round(state.serverScore ?? state.localScore ?? 0)}/100 risk. What should I do?`)}`;
      chrome.tabs.create({ url });
    }
    window.close();
  });

  document.getElementById('btn-history').addEventListener('click', async () => {
    if (assistantUrl) {
      // Open full domain profile page instead of timeline filter
      chrome.tabs.create({ url: `${assistantUrl}/domain/${encodeURIComponent(state.domain)}` });
    }
    window.close();
  });

  // Block this domain instantly
  document.getElementById('btn-block-domain').addEventListener('click', async () => {
    const { blocklist = [], apiKey: ak, assistantUrl: au } = await chrome.storage.local.get(['blocklist', 'apiKey', 'assistantUrl']);
    if (!blocklist.includes(state.domain)) {
      blocklist.push(state.domain);
      await chrome.storage.local.set({ blocklist });
    }
    // Sync to server
    if (ak && au) {
      fetchWithTimeout(`${au}/api/extension/blocklist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Api-Key': ak },
        body: JSON.stringify({ domain: state.domain }),
      }, 5000).catch((e) => { console.warn('[AssIstant] block-domain sync failed:', e.message); });
    }
    // Show quick feedback then close
    const btn = document.getElementById('btn-block-domain');
    if (btn) { btn.textContent = '✓'; btn.disabled = true; }
    setTimeout(() => window.close(), 600);
  });

  // Pause / resume
  document.getElementById('btn-pause').addEventListener('click', async () => {
    if (state.paused) {
      await chrome.storage.local.remove('pausedUntil');
    } else {
      const { defaultPauseMins = 30 } = await chrome.storage.local.get('defaultPauseMins');
      await chrome.storage.local.set({ pausedUntil: Date.now() + defaultPauseMins * 60 * 1000 });
    }
    window.close();
  });

  // Inline resume from banner
  const resumeInline = document.getElementById('btn-resume-inline');
  if (resumeInline) {
    resumeInline.addEventListener('click', async () => {
      await chrome.storage.local.remove('pausedUntil');
      window.close();
    });
  }

  // Show blocked domain count
  chrome.storage.local.get('blocklist').then(({ blocklist = [] }) => {
    const wrap = document.getElementById('stat-blocked-wrap');
    const num = document.getElementById('stat-blocked');
    if (wrap && num && blocklist.length > 0) {
      num.textContent = blocklist.length;
      wrap.style.display = '';
    }
  });

  // Local per-domain visit sparkline (ring-buffer from chrome.storage.local)
  if (state.domain) {
    const histKey = `domainHistory_${state.domain}`;
    chrome.storage.local.get(histKey).then((data) => {
      const hist = data[histKey] || [];
      if (hist.length < 2) return;
      const sparkRow = document.getElementById('popup-domain-sparkline');
      if (!sparkRow) return;
      const W = 120, H = 28, PAD = 3;
      const scores = hist.map(h => h.score ?? 0);
      const min = Math.min(...scores), max = Math.max(...scores);
      const range = max - min || 1;
      const points = scores.map((v, i) => {
        const x = PAD + (i / (scores.length - 1)) * (W - PAD * 2);
        const y = H - PAD - ((v - min) / range) * (H - PAD * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      }).join(' ');
      const lastScore = scores[scores.length - 1];
      const color = lastScore >= 75 ? '#ff5c7a' : lastScore >= 50 ? '#ffa24c' : '#22c55e';
      sparkRow.innerHTML = `
        <div class="domain-sparkline-wrap">
          <span class="domain-sparkline-label">${escHtml(state.domain)} — ${hist.length} visits</span>
          <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="display:block">
            <polyline points="${points}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </div>
      `;
      sparkRow.style.display = '';
    });
  }

  // Fetch sparkline history
  if (assistantUrl && state.sent) {
    fetchWithTimeout(`${assistantUrl}/api/extension/score-history`, {
      headers: { 'X-Api-Key': (await chrome.storage.local.get('apiKey')).apiKey || '' },
    }, 5000).then(r => r.ok ? r.json() : null).then(history => {
      const sparkRow = document.getElementById('popup-sparkline-row');
      if (sparkRow && history && history.length >= 2) {
        sparkRow.innerHTML = `
          <div class="popup-sparkline-wrap">
            <span class="popup-sparkline-label">7-day risk trend</span>
            ${buildSparkline(history)}
          </div>
        `;
      }
    }).catch((e) => { console.warn('[AssIstant] sparkline fetch failed:', e.message); });
  }
}

function countCategory(trackers, cat) {
  return trackers.filter(t => t.category === cat).length;
}

function defaultMessage(level, count) {
  if (level === 'high')   return `High privacy risk. ${count} tracker${count !== 1 ? 's' : ''} found.`;
  if (level === 'medium') return `Moderate tracking. ${count} tracker${count !== 1 ? 's' : ''} detected.`;
  if (level === 'low')    return count > 0 ? `Low risk. ${count} tracker${count !== 1 ? 's' : ''} detected.` : 'No trackers detected on this page.';
  return 'Monitoring this page…';
}

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── Init ──────────────────────────────────────────────────────────────────────
async function init() {
  // Check configured
  const { apiKey, assistantUrl } = await chrome.storage.local.get(['apiKey', 'assistantUrl']);
  if (!apiKey || !assistantUrl) {
    renderUnconfigured();
    return;
  }

  // Get current tab info
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.url) {
    try {
      const hostname = new URL(tab.url).hostname;
      el('domain').textContent = hostname;
    } catch (_) {}
  }

  // Get state from background
  const state = await chrome.runtime.sendMessage({ type: 'GET_TAB_STATE' });

  if (!state) {
    el('main').innerHTML = `
      <div class="popup-unconfigured">
        <div class="popup-unconfigured-icon">🌐</div>
        <h2>No Data Yet</h2>
        <p>Navigate to a page and AssIstant will start monitoring.</p>
      </div>
    `;
    return;
  }

  await renderState(state);
  initTabs(assistantUrl, apiKey, state);
}

// ── Tab switching ─────────────────────────────────────────────────────────────
function initTabs(assistantUrl, apiKey, state) {
  const tabs = document.querySelectorAll('.popup-tab');
  const panels = {
    score:    document.getElementById('tab-score'),
    history:  document.getElementById('tab-history'),
    settings: document.getElementById('tab-settings'),
  };

  tabs.forEach(tab => {
    tab.addEventListener('click', () => {
      tabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      const key = tab.dataset.tab;
      Object.entries(panels).forEach(([k, p]) => {
        if (p) p.style.display = k === key ? 'block' : 'none';
      });
      if (key === 'history') loadHistoryTab(assistantUrl, apiKey, state);
      if (key === 'settings') loadSettingsTab();
    });
  });
}

async function loadHistoryTab(assistantUrl, apiKey, state) {
  const container = document.getElementById('history-content');
  if (!container || container.dataset.loaded) return;
  container.dataset.loaded = '1';

  try {
    const resp = await fetchWithTimeout(`${assistantUrl}/api/extension/score-history`, {
      headers: { 'X-Api-Key': apiKey },
    }, 8000);
    const history = resp.ok ? await resp.json() : [];

    if (!history || history.length === 0) {
      container.innerHTML = `<p class="popup-history-empty">No history yet — visit some pages first.</p>`;
      return;
    }

    const sparkSvg = buildSparkline(history);
    const rows = history.slice().reverse().slice(0, 10).map(h => {
      const d = new Date(h.date || h.timestamp || '');
      const dateStr = isNaN(d) ? '—' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      const lvl = h.score >= 70 ? 'high' : h.score >= 40 ? 'medium' : 'low';
      return `<div class="hist-row">
        <span class="hist-date">${dateStr}</span>
        <span class="hist-score ${lvl}">${Math.round(h.score)}</span>
      </div>`;
    }).join('');

    container.innerHTML = `
      <div class="popup-sparkline-wrap" style="margin-bottom:10px">${sparkSvg}</div>
      <div class="hist-list">${rows}</div>
    `;
  } catch {
    container.innerHTML = `<p class="popup-history-empty">Failed to load history.</p>`;
  }
}

async function loadSettingsTab() {
  const data = await chrome.storage.local.get(['notifyHighRisk', 'autoSync', 'contentScript']);
  const notify  = document.getElementById('ps-notify');
  const autosync = document.getElementById('ps-autosync');
  const content = document.getElementById('ps-content');

  if (notify)  notify.checked  = data.notifyHighRisk  !== false;
  if (autosync) autosync.checked = data.autoSync       !== false;
  if (content) content.checked  = data.contentScript  !== false;

  [notify, autosync, content].forEach(inp => {
    if (!inp) return;
    inp.addEventListener('change', async () => {
      await chrome.storage.local.set({
        notifyHighRisk: document.getElementById('ps-notify').checked,
        autoSync:       document.getElementById('ps-autosync').checked,
        contentScript:  document.getElementById('ps-content').checked,
      });
    });
  });

  document.getElementById('ps-open-options')?.addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });
}

init().catch(console.error);
