/**
 * console-radar / options.js
 * Enterprise settings: default-OFF explainer + trusted sites, theme,
 * buffer size, and danger-zone wipe for pins/snapshots.
 */

const input = document.getElementById('maxBuffer');
const themeSel = document.getElementById('theme');
const status = document.getElementById('status');
const trustList = document.getElementById('trustList');
const trustStatus = document.getElementById('trustStatus');

const THEMES = ['system', 'enterprise', 'enterprise-dark', 'contrast'];
const MIN = 50;
const MAX = 10000;
const DEFAULT = 1000;

function normalizeTheme(t) {
  if (THEMES.includes(t)) return t;
  if (t === 'dark' || t === 'dracula' || t === 'nord') return 'enterprise-dark';
  if (t === 'light') return 'enterprise';
  return 'system';
}

function applyTheme(t) {
  const theme = normalizeTheme(t);
  if (theme === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', theme);
}

function show(msg) {
  status.textContent = msg;
  setTimeout(() => { if (status.textContent === msg) status.textContent = ''; }, 2600);
}

async function renderTrusted() {
  let hosts = [];
  try {
    const res = await chrome.runtime.sendMessage({ type: 'CONSOLE_SCOPE_TRUSTED' }).catch(() => null);
    if (res && res.ok) hosts = res.trustedHosts || [];
    else {
      const stored = await chrome.storage.sync.get({ cs_trusted_hosts: [] });
      hosts = Array.isArray(stored.cs_trusted_hosts) ? stored.cs_trusted_hosts : [];
    }
  } catch {
    hosts = [];
  }
  trustList.innerHTML = '';
  if (hosts.length === 0) {
    trustList.innerHTML = `<p style="margin:6px 0;">No trusted sites. Monitoring stays off everywhere until you enable it per tab.</p>`;
    return;
  }
  for (const host of hosts) {
    const row = document.createElement('div');
    row.className = 'cs-trust-row';
    const name = document.createElement('span');
    name.style.flex = '1';
    name.textContent = host;
    const btn = document.createElement('button');
    btn.className = 'cs-btn small danger';
    btn.type = 'button';
    btn.textContent = 'Remove';
    btn.addEventListener('click', async () => {
      await chrome.runtime.sendMessage({ type: 'CONSOLE_SCOPE_UNTRUST', host }).catch(() => {});
      trustStatus.textContent = `Removed ${host} — monitoring is off there again.`;
      setTimeout(() => { trustStatus.textContent = ''; }, 2600);
      await renderTrusted();
    });
    row.append(name, btn);
    trustList.appendChild(row);
  }
}

try {
  const stored = await chrome.storage.sync.get({ maxBufferSize: DEFAULT, cs_theme: 'system' });
  const n = Number(stored.maxBufferSize);
  input.value = String(Number.isFinite(n) ? Math.min(Math.max(Math.floor(n), MIN), MAX) : DEFAULT);
  themeSel.value = normalizeTheme(stored.cs_theme || 'system');
  applyTheme(themeSel.value);
} catch {
  input.value = String(DEFAULT);
}
void renderTrusted();

/* Incognito access status + shortcut (the toolbar icon is hidden in
   incognito until the user flips "Allow in Incognito"). */
const incogStatus = document.getElementById('incogStatus');
const incogOpen = document.getElementById('incogOpen');
try {
  const allowed = await new Promise((resolve) => {
    try {
      chrome.extension.isAllowedIncognitoAccess((a) => resolve(a === true));
    } catch { resolve(true); }
  });
  if (allowed) {
    incogStatus.textContent = 'Incognito access: allowed — Console Radar can monitor incognito tabs.';
    incogStatus.style.color = 'var(--ok)';
    incogOpen.style.display = 'none';
  } else {
    incogStatus.innerHTML = 'Incognito access: <strong>not allowed</strong> — to monitor incognito tabs, open Console Radar on chrome://extensions and switch on “Allow in Incognito”.';
    incogStatus.style.color = 'var(--warning)';
  }
} catch { /* ignore */ }
incogOpen.addEventListener('click', () => {
  void chrome.tabs.create({ url: 'chrome://extensions' }).catch(() => {});
});

themeSel.addEventListener('change', () => applyTheme(themeSel.value));

/* Global ignore rules (per-site rules live in the panel drawer). */
const IGNORE_KEY = 'cs_ignore_v1';
const ignoreTa = document.getElementById('ignoreGlobal');
const ignoreStatus = document.getElementById('ignoreStatus');
try {
  const stored = await chrome.storage.sync.get({ [IGNORE_KEY]: { global: [], sites: {} } });
  const v = stored[IGNORE_KEY] || {};
  ignoreTa.value = (Array.isArray(v.global) ? v.global : []).join('\n');
} catch { ignoreTa.value = ''; }

document.getElementById('saveIgnore').addEventListener('click', async () => {
  const patterns = ignoreTa.value.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 200);
  const invalid = [];
  for (const p of patterns) {
    try { new RegExp(p); } catch { invalid.push(p); }
  }
  if (invalid.length) {
    ignoreStatus.style.color = 'var(--error)';
    ignoreStatus.textContent = `Invalid regex: ${invalid[0]}`;
    return;
  }
  try {
    const stored = await chrome.storage.sync.get({ [IGNORE_KEY]: { global: [], sites: {} } });
    const v = stored[IGNORE_KEY] || {};
    await chrome.storage.sync.set({ [IGNORE_KEY]: { global: patterns, sites: v.sites && typeof v.sites === 'object' ? v.sites : {} } });
    ignoreTa.value = patterns.join('\n');
    ignoreStatus.style.color = 'var(--ok)';
    ignoreStatus.textContent = `Saved ${patterns.length} global rule(s).`;
  } catch {
    ignoreStatus.style.color = 'var(--error)';
    ignoreStatus.textContent = 'Could not save ignore rules.';
  }
  setTimeout(() => { if (ignoreStatus.textContent.startsWith('Saved')) ignoreStatus.textContent = ''; }, 2600);
});

document.getElementById('save').addEventListener('click', async () => {
  const n = Math.min(Math.max(Math.floor(Number(input.value)), MIN), MAX);
  if (!Number.isFinite(n)) {
    show('Please enter a number.');
    return;
  }
  input.value = String(n);
  try {
    await chrome.storage.sync.set({ maxBufferSize: n, cs_theme: normalizeTheme(themeSel.value) });
    applyTheme(themeSel.value);
    show(`Saved — buffer ${n}, theme ${normalizeTheme(themeSel.value)}.`);
  } catch {
    show('Could not save settings.');
  }
});

document.getElementById('wipe').addEventListener('click', async () => {
  try {
    await chrome.storage.local.remove(['cs_pinned_v1', 'cs_snapshots_v1']);
    show('Locked entries and snapshots deleted.');
  } catch {
    show('Could not wipe local data.');
  }
});
