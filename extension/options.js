// options.js — AssIstant Privacy Monitor Options Logic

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

function showStatus(id, msg, type) {
  const el_ = el(id);
  el_.textContent = msg;
  el_.className = `status-msg ${type}`;
  setTimeout(() => { el_.className = 'status-msg'; }, 4000);
}

function formatDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  } catch { return iso; }
}

function maskKey(key) {
  if (!key) return '';
  return key.slice(0, 8) + '•'.repeat(Math.max(0, key.length - 12)) + key.slice(-4);
}

// ── Blocklist rendering ───────────────────────────────────────────────────────
let blocklist = [];

function renderBlocklist() {
  const wrap = el('blocklist-chips');
  if (blocklist.length === 0) {
    wrap.innerHTML = '<span class="blocklist-empty">No domains ignored</span>';
    return;
  }
  wrap.innerHTML = blocklist.map((domain, i) => `
    <div class="blocklist-chip">
      <span>${escHtml(domain)}</span>
      <button data-i="${i}" aria-label="Remove ${escHtml(domain)}">✕</button>
    </div>
  `).join('');
  wrap.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      blocklist.splice(Number(btn.dataset.i), 1);
      renderBlocklist();
      saveBlocklist();
    });
  });
}

async function saveBlocklist() {
  await chrome.storage.local.set({ blocklist });
}

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// ── Load saved settings ───────────────────────────────────────────────────────
async function loadSettings() {
  const data = await chrome.storage.local.get([
    'assistantUrl', 'apiKey',
    'notifyHighRisk', 'autoSync', 'contentScript',
    'blocklist',
  ]);

  if (data.assistantUrl) el('url-input').value = data.assistantUrl;
  if (data.apiKey)       el('key-input').value = data.apiKey;

  el('toggle-notify').checked  = data.notifyHighRisk  !== false;
  el('toggle-autosync').checked = data.autoSync        !== false;
  el('toggle-content').checked  = data.contentScript   !== false;

  blocklist = Array.isArray(data.blocklist) ? data.blocklist : [];
  renderBlocklist();
}

// ── Test connection ───────────────────────────────────────────────────────────
async function testConnection(url, key) {
  const dot = el('conn-dot');
  const msg = el('conn-msg');
  const wrap = el('conn-status');
  wrap.style.display = 'flex';
  dot.className = 'conn-dot';
  msg.textContent = 'Testing…';

  try {
    const resp = await fetchWithTimeout(`${url}/api/extension/ping`, {
      method: 'GET',
      headers: { 'X-Api-Key': key },
    }, 6000);

    if (resp.ok) {
      dot.className = 'conn-dot ok';
      msg.textContent = 'Connected — dashboard is reachable';
      return true;
    } else if (resp.status === 401) {
      dot.className = 'conn-dot err';
      msg.textContent = 'Invalid API key — check your Settings page';
      return false;
    } else {
      dot.className = 'conn-dot err';
      msg.textContent = `Server responded ${resp.status} — check URL`;
      return false;
    }
  } catch (e) {
    dot.className = 'conn-dot err';
    msg.textContent = `Cannot reach dashboard — check URL (${e.message})`;
    return false;
  }
}

// ── Keys table ────────────────────────────────────────────────────────────────
async function loadKeys(url, key) {
  if (!url || !key) return;
  try {
    const resp = await fetchWithTimeout(`${url}/api/extension/keys`, {
      headers: { 'X-Api-Key': key },
    }, 6000);
    if (!resp.ok) return;
    const keys = await resp.json();
    if (!Array.isArray(keys) || keys.length === 0) return;

    el('keys-empty').style.display = 'none';
    const table = el('keys-table');
    table.style.display = 'table';
    el('keys-tbody').innerHTML = keys.map(k => `
      <tr>
        <td class="key-masked">${escHtml(maskKey(k.key_prefix || k.key_id || ''))}</td>
        <td>${formatDate(k.created_at)}</td>
        <td><span class="key-active-badge">Active</span></td>
        <td>
          <button class="btn btn-danger" style="padding:4px 10px;font-size:11px" data-id="${k.key_id}">Revoke</button>
        </td>
      </tr>
    `).join('');

    el('keys-tbody').querySelectorAll('[data-id]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!confirm('Revoke this API key?')) return;
        const r = await fetchWithTimeout(`${url}/api/extension/keys/${btn.dataset.id}`, {
          method: 'DELETE',
          headers: { 'X-Api-Key': key },
        }, 6000);
        if (r.ok) {
          btn.closest('tr').remove();
        }
      });
    });
  } catch (_) {}
}

// ── Event listeners ───────────────────────────────────────────────────────────
el('btn-save').addEventListener('click', async () => {
  const url = el('url-input').value.trim().replace(/\/$/, '');
  const key = el('key-input').value.trim();

  if (!url) { showStatus('save-status', 'Please enter your AssIstant URL.', 'error'); return; }
  if (!key)  { showStatus('save-status', 'Please enter an API key.', 'error'); return; }

  await chrome.storage.local.set({ assistantUrl: url, apiKey: key });
  const ok = await testConnection(url, key);

  if (ok) {
    showStatus('save-status', 'Settings saved.', 'success');
    await loadKeys(url, key);
  } else {
    showStatus('save-status', 'Settings saved, but connection test failed.', 'error');
  }
});

el('btn-clear-key').addEventListener('click', async () => {
  el('key-input').value = '';
  await chrome.storage.local.remove('apiKey');
  el('conn-status').style.display = 'none';
  showStatus('save-status', 'API key cleared.', 'success');
});

el('btn-save-prefs').addEventListener('click', async () => {
  await chrome.storage.local.set({
    notifyHighRisk: el('toggle-notify').checked,
    autoSync:       el('toggle-autosync').checked,
    contentScript:  el('toggle-content').checked,
  });
  showStatus('prefs-status', 'Preferences saved.', 'success');
  // Push to server if connected
  const { assistantUrl, apiKey } = await chrome.storage.local.get(['assistantUrl', 'apiKey']);
  await pushExtensionSettings(assistantUrl, apiKey);
});

el('btn-add-block').addEventListener('click', () => {
  const domain = el('blocklist-input').value.trim().toLowerCase()
    .replace(/^https?:\/\//, '').split('/')[0];
  if (!domain || blocklist.includes(domain)) return;
  blocklist.push(domain);
  renderBlocklist();
  saveBlocklist();
  el('blocklist-input').value = '';
});

el('blocklist-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') el('btn-add-block').click();
});

el('btn-open-settings').addEventListener('click', async () => {
  const { assistantUrl } = await chrome.storage.local.get('assistantUrl');
  if (assistantUrl) {
    chrome.tabs.create({ url: assistantUrl + '/settings' });
  }
});

// ── Server blocklist sync ─────────────────────────────────────────────────────
let serverBlocklist = [];

function renderServerBlocklist() {
  const wrap = el('server-blocklist-chips');
  if (!wrap) return;
  if (serverBlocklist.length === 0) {
    wrap.innerHTML = '<span class="blocklist-empty">None</span>';
    return;
  }
  wrap.innerHTML = serverBlocklist.map((domain, i) => `
    <div class="blocklist-chip">
      <span>${escHtml(domain)}</span>
      <button data-si="${i}" aria-label="Remove ${escHtml(domain)} from server">✕</button>
    </div>
  `).join('');
  wrap.querySelectorAll('[data-si]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const domain = serverBlocklist[Number(btn.dataset.si)];
      const { assistantUrl, apiKey } = await chrome.storage.local.get(['assistantUrl', 'apiKey']);
      if (!assistantUrl || !apiKey) return;
      const r = await fetchWithTimeout(`${assistantUrl}/api/extension/blocklist`, {
        method: 'DELETE',
        headers: { 'X-Api-Key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain }),
      }).catch(() => null);
      if (r && r.ok) {
        serverBlocklist.splice(Number(btn.dataset.si), 1);
        renderServerBlocklist();
      }
    });
  });
}

el('btn-sync-blocklist').addEventListener('click', async () => {
  const { assistantUrl, apiKey } = await chrome.storage.local.get(['assistantUrl', 'apiKey']);
  if (!assistantUrl || !apiKey) {
    showStatus('sync-status', 'Save URL and API key first.', 'error');
    return;
  }
  showStatus('sync-status', 'Syncing…', '');
  try {
    const resp = await fetchWithTimeout(`${assistantUrl}/api/extension/blocklist`, {
      headers: { 'X-Api-Key': apiKey },
    }, 8000);
    if (!resp.ok) throw new Error(`${resp.status}`);
    const data = await resp.json();
    serverBlocklist = Array.isArray(data) ? data.map(d => (typeof d === 'string' ? d : d.domain)) : [];

    // Merge server list into local
    let merged = false;
    for (const domain of serverBlocklist) {
      if (!blocklist.includes(domain)) {
        blocklist.push(domain);
        merged = true;
      }
    }
    if (merged) {
      renderBlocklist();
      await saveBlocklist();
    }

    el('server-blocklist-wrap').style.display = 'block';
    renderServerBlocklist();
    showStatus('sync-status', `Synced — ${serverBlocklist.length} server domains`, 'success');
  } catch (e) {
    showStatus('sync-status', `Sync failed: ${e.message}`, 'error');
  }
});

// ── Onboarding wizard ─────────────────────────────────────────────────────────
function showWizardStep(n) {
  [1, 2, 3].forEach(i => {
    const s = el(`wiz-step-${i}`);
    if (s) s.style.display = i === n ? 'block' : 'none';
  });
}

function initWizard() {
  const overlay = el('wizard-overlay');
  if (!overlay) return;
  overlay.style.display = 'flex';
  showWizardStep(1);

  // Next buttons from step 1
  overlay.querySelectorAll('.wizard-next').forEach(btn => {
    btn.addEventListener('click', () => showWizardStep(Number(btn.dataset.next)));
  });
  // Back buttons
  overlay.querySelectorAll('.wizard-back').forEach(btn => {
    btn.addEventListener('click', () => showWizardStep(Number(btn.dataset.back)));
  });

  // Step 2 next
  el('wiz-url-next').addEventListener('click', () => {
    const url = el('wiz-url').value.trim().replace(/\/$/, '');
    if (!url) { el('wiz-url').focus(); return; }
    el('url-input').value = url; // sync to main form
    showWizardStep(3);
  });

  // Step 3 connect
  el('wiz-connect').addEventListener('click', async () => {
    const url = el('wiz-url').value.trim().replace(/\/$/, '') || el('url-input').value.trim().replace(/\/$/, '');
    const key = el('wiz-key').value.trim();
    if (!key) { el('wiz-key').focus(); return; }

    const dot = el('wiz-conn-dot');
    const msg = el('wiz-conn-msg');
    el('wiz-conn-status').style.display = 'flex';
    dot.className = 'conn-dot';
    msg.textContent = 'Testing…';

    try {
      const resp = await fetchWithTimeout(`${url}/api/extension/ping`, {
        method: 'GET',
        headers: { 'X-Api-Key': key },
      }, 6000);
      if (resp.ok) {
        await chrome.storage.local.set({ assistantUrl: url, apiKey: key });
        el('url-input').value = url;
        el('key-input').value = key;
        overlay.style.display = 'none';
        showStatus('save-status', 'Connected! Extension is ready.', 'success');
        loadKeys(url, key);
      } else {
        dot.className = 'conn-dot err';
        msg.textContent = resp.status === 401 ? 'Invalid API key' : `Server error ${resp.status}`;
      }
    } catch (e) {
      dot.className = 'conn-dot err';
      msg.textContent = `Cannot reach dashboard (${e.message})`;
    }
  });
}

// ── Server extension-settings sync ───────────────────────────────────────────
async function syncExtensionSettings(url, key) {
  if (!url || !key) return;
  try {
    // Pull server settings and merge into local
    const resp = await fetchWithTimeout(`${url}/api/user/extension-settings`, {
      headers: { 'X-Api-Key': key },
    }, 8000);
    if (resp.ok) {
      const serverSettings = await resp.json();
      // Apply server overrides for known keys (non-destructive merge)
      const updates = {};
      if (typeof serverSettings.notifyHighRisk === 'boolean') updates.notifyHighRisk = serverSettings.notifyHighRisk;
      if (typeof serverSettings.autoSync === 'boolean') updates.autoSync = serverSettings.autoSync;
      if (typeof serverSettings.contentScript === 'boolean') updates.contentScript = serverSettings.contentScript;
      if (Object.keys(updates).length > 0) {
        await chrome.storage.local.set(updates);
        // Re-apply to UI
        if (typeof updates.notifyHighRisk === 'boolean') el('toggle-notify').checked = updates.notifyHighRisk;
        if (typeof updates.autoSync === 'boolean') el('toggle-autosync').checked = updates.autoSync;
        if (typeof updates.contentScript === 'boolean') el('toggle-content').checked = updates.contentScript;
      }
    }
  } catch (_) {}
}

async function pushExtensionSettings(url, key) {
  if (!url || !key) return;
  const prefs = {
    notifyHighRisk: el('toggle-notify').checked,
    autoSync:       el('toggle-autosync').checked,
    contentScript:  el('toggle-content').checked,
  };
  try {
    await fetchWithTimeout(`${url}/api/user/extension-settings`, {
      method: 'PUT',
      headers: { 'X-Api-Key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify(prefs),
    }, 8000);
  } catch (_) {}
}

// ── Save-on-blur / save-on-change for individual fields ──────────────────────
async function autoSaveField(key, value) {
  await chrome.storage.local.set({ [key]: value });
  const { assistantUrl, apiKey } = await chrome.storage.local.get(['assistantUrl', 'apiKey']);
  if (assistantUrl && apiKey) {
    await pushExtensionSettings(assistantUrl, apiKey);
  }
}

// Text fields: save on blur
el('url-input').addEventListener('blur', async () => {
  const v = el('url-input').value.trim().replace(/\/$/, '');
  if (v) await chrome.storage.local.set({ assistantUrl: v });
});

el('key-input').addEventListener('blur', async () => {
  const v = el('key-input').value.trim();
  if (v) await chrome.storage.local.set({ apiKey: v });
});

// Toggles: save on change
el('toggle-notify').addEventListener('change', () => autoSaveField('notifyHighRisk', el('toggle-notify').checked));
el('toggle-autosync').addEventListener('change', () => autoSaveField('autoSync', el('toggle-autosync').checked));
el('toggle-content').addEventListener('change', () => autoSaveField('contentScript', el('toggle-content').checked));

// ── Init ──────────────────────────────────────────────────────────────────────
loadSettings().then(async () => {
  const { assistantUrl, apiKey } = await chrome.storage.local.get(['assistantUrl', 'apiKey']);
  if (assistantUrl && apiKey) {
    await loadKeys(assistantUrl, apiKey);
    await syncExtensionSettings(assistantUrl, apiKey);
  } else {
    // First run — show wizard
    initWizard();
  }
});
