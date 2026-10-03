/**
 * console-radar / panel.js — enterprise DevTools panel.
 * DEFAULT-OFF monitoring with an explicit enable switch, sidebar navigation,
 * sidebar navigation with live counts, lock (pin), reorder, snapshots, and
 * multi-format export (JSON / CSV / TXT / Markdown / HTML).
 */

const TABS = [
  { id: 'all', label: 'All events' },
  { id: 'errors', label: 'Errors' },
  { id: 'warnings', label: 'Warnings' },
  { id: 'logs', label: 'Logs' },
  { id: 'sent', label: 'Network sent' },
  { id: 'received', label: 'Network received' }
];

const THEMES = ['system', 'enterprise', 'enterprise-dark', 'contrast'];
const PIN_KEY = 'cs_pinned_v1';
const SNAP_KEY = 'cs_snapshots_v1';
const THEME_KEY = 'cs_theme';
const IGNORE_KEY = 'cs_ignore_v1';

/** Map legacy playful theme values to the enterprise set. */
function normalizeTheme(t) {
  if (THEMES.includes(t)) return t;
  if (t === 'dark' || t === 'dracula' || t === 'nord') return 'enterprise-dark';
  if (t === 'light') return 'enterprise';
  return 'system';
}

const state = {
  tabId: null,
  tabUrl: '',
  enabled: false,   // capture is OFF until the user opts in
  host: '',
  trusted: false,
  entries: [],
  pinned: [],          // Array<entry> in manual order; survives clear + reload
  snapshots: [],       // Array<{id,name,createdAt,tabUrl,count,entries}>
  filter: 'all',
  query: '',
  regexMode: false,
  sort: 'newest',
  onlyTop: false,
  lockedOnly: false,
  groupSimilar: true,
  autoScroll: true,
  paused: false,
  pending: [],
  collapsed: new Set(),   // collapsed stream sections (errors/warnings/logs/network)
  standalone: false,      // true when opened as a full-height tab (?tab=<id>)
  viewingSnapshot: null, // snapshot id when inspecting a saved view
  incognito: false,
  incognitoBlocked: false,
  waterfall: false,       // network timeline view
  dashOpen: false,        // monitored-tabs dashboard drawer
  ignore: { global: [], sites: {} },   // raw ignore rules from storage
  compiledIgnores: []     // RegExp[] for the current site (+ global)
};

const $ = (id) => document.getElementById(id);
const listEl = $('list');
const pinnedListEl = $('pinnedList');
const sideNavEl = $('sideNav');

/* ---------------- utils ---------------- */

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function formatTime(ts) {
  try {
    const d = new Date(ts);
    const p = (n, l = 2) => String(n).padStart(l, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
  } catch { return ''; }
}

function badgeLabel(e) {
  if (e.category === 'error' || e.kind === 'network-error') return e.transport?.startsWith('webrequest') ? 'NET ERR' : (e.level || e.method || 'ERROR');
  if (e.category === 'warning') return 'WARN';
  if (e.category === 'network-sent') return e.method === 'SEND' || e.method === 'CONNECT' ? 'WS' : (e.method || 'SENT');
  if (e.category === 'network-received') return e.method === 'MESSAGE' || e.method === 'CLOSE' ? 'WS' : String(e.status ?? 'NET');
  return (e.level || e.category || 'LOG').toUpperCase();
}

function severityRank(e) {
  if (e.category === 'error') return 0;
  if (e.category === 'warning') return 1;
  if (e.kind === 'resource-error' || e.kind === 'network-error') return 2;
  if (e.category === 'info') return 3;
  if (e.category === 'network-sent' || e.category === 'network-received') return 4;
  return 5;
}

function isNetwork(e) {
  return String(e.kind || '').startsWith('network') || e.kind === 'resource-error';
}

function matchesFilter(e, filter) {
  switch (filter) {
    case 'errors': return e.category === 'error' || e.kind === 'network-error' || e.kind === 'resource-error';
    case 'warnings': return e.category === 'warning';
    case 'logs': return e.category === 'log' || e.category === 'info' || e.category === 'debug';
    case 'sent': return e.direction === 'sent' && String(e.kind || '').startsWith('network');
    case 'received': return e.direction === 'received' && isNetwork(e);
    default: return true;
  }
}

const GROUPS = [
  { id: 'errors', label: 'Errors' },
  { id: 'warnings', label: 'Warnings' },
  { id: 'logs', label: 'Logs & info' },
  { id: 'network', label: 'Network' }
];

function groupOf(e) {
  if (e.category === 'error' || e.kind === 'network-error' || e.kind === 'resource-error') return 'errors';
  if (e.category === 'warning') return 'warnings';
  if (e.category === 'network-sent' || e.category === 'network-received') return 'network';
  return 'logs';
}

function sourceOf(e) {
  if (e.filename) return `${e.filename}${e.lineno != null ? ':' + e.lineno : ''}${e.colno != null ? ':' + e.colno : ''}`;
  const u = e.url || e.pageUrl || '';
  return u ? String(u).replace(/^https?:\/\//, '').slice(0, 90) : '';
}

function metaOf(e) {
  const bits = [];
  if (isNetwork(e)) {
    const parts = [];
    if (e.method) parts.push(String(e.method).toUpperCase());
    if (e.status !== undefined && e.status !== null && e.status !== '') parts.push(String(e.status) + (e.statusText ? ` ${e.statusText}` : ''));
    if (e.durationMs !== undefined && e.durationMs !== null) parts.push(`${e.durationMs} ms`);
    if (parts.length) bits.push(parts.join(' · '));
  }
  const src = sourceOf(e);
  if (src) bits.push(src);
  if (e.isTopFrame === false) bits.push('iframe');
  return bits;
}

function queryMatcher() {
  const q = state.query;
  if (!q) return () => true;
  const useRegex = state.regexMode || (q.startsWith('/') && q.length > 2);
  if (useRegex) {
    try {
      const body = q.startsWith('/') ? q.replace(/^\/(.*)\/?$/, '$1') : q;
      const re = new RegExp(body, 'i');
      return (e) => re.test(hay(e));
    } catch { /* invalid regex -> fall back to plain search */ }
  }
  const toks = q.toLowerCase().split(/\s+/).filter(Boolean);
  return (e) => {
    const h = hay(e).toLowerCase();
    return toks.every((t) => h.includes(t));
  };
}

function hay(e) {
  return [e.preview, e.message, e.url, e.pageUrl, e.stack, e.requestBodyPreview,
    e.responseBodyPreview, e.status, e.method, e.transport, e.filename]
    .filter(Boolean).map(String).join('\n');
}

/* ---------------- ignore rules ---------------- */

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compilePatterns(list) {
  const out = [];
  for (const p of Array.isArray(list) ? list : []) {
    const src = String(p || '').trim();
    if (!src) continue;
    try { out.push(new RegExp(src, 'i')); } catch { /* invalid regex: skip */ }
  }
  return out;
}

function currentIgnorePatterns() {
  const site = (state.ignore.sites && state.ignore.sites[state.host]) || [];
  return [...(state.ignore.global || []), ...site];
}

function isIgnored(e) {
  if (state.compiledIgnores.length === 0) return false;
  const text = [e.preview, e.message, e.url, e.stack, e.pageUrl]
    .filter(Boolean).map(String).join('\n');
  if (!text) return false;
  return state.compiledIgnores.some((re) => re.test(text));
}

async function loadIgnoreRules() {
  try {
    const stored = await chrome.storage.sync.get({ [IGNORE_KEY]: { global: [], sites: {} } });
    const v = stored[IGNORE_KEY] || {};
    state.ignore = {
      global: Array.isArray(v.global) ? v.global : [],
      sites: v.sites && typeof v.sites === 'object' ? v.sites : {}
    };
  } catch { state.ignore = { global: [], sites: {} }; }
  state.compiledIgnores = compilePatterns(currentIgnorePatterns());
}

async function saveIgnoreRules() {
  try { await chrome.storage.sync.set({ [IGNORE_KEY]: state.ignore }); } catch { /* quota */ }
  state.compiledIgnores = compilePatterns(currentIgnorePatterns());
}

function baseVisible(source) {
  const match = queryMatcher();
  return source.filter((e) =>
    matchesFilter(e, state.filter) && match(e) && !isIgnored(e) &&
    (!state.onlyTop || e.isTopFrame !== false));
}

function sorted(list) {
  const arr = [...list];
  if (state.sort === 'oldest') arr.sort((a, b) => a.timestamp - b.timestamp);
  else if (state.sort === 'severity') arr.sort((a, b) => severityRank(a) - severityRank(b) || b.timestamp - a.timestamp);
  else arr.sort((a, b) => b.timestamp - a.timestamp);
  return arr;
}

/** Group by category + normalized preview for the "Group similar" mode. */
function groupEntries(list) {
  if (!state.groupSimilar) return list.map((e) => ({ key: e.id, items: [e] }));
  const map = new Map();
  for (const e of list) {
    const norm = String(e.preview || e.message || '').replace(/\d{2,}|\b0x[0-9a-f]+\b/gi, '#').slice(0, 140);
    const key = `${e.category}|${e.kind}|${norm}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(e);
  }
  return [...map.entries()].map(([key, items]) => ({ key, items }));
}

/* ---------------- theme ---------------- */

function showAlert(html) {
  const b = $('alertBanner');
  if (!b) return;
  b.innerHTML = html;
  b.classList.add('show');
  const act = $('alertAction');
  if (act) act.addEventListener('click', () => { void chrome.tabs.create({ url: 'chrome://extensions' }).catch(() => {}); });
}

function hideAlert() {
  const b = $('alertBanner');
  if (b) { b.classList.remove('show'); b.innerHTML = ''; }
}

function isAllowedIncognito() {
  return new Promise((resolve) => {
    try {
      if (!chrome.extension || typeof chrome.extension.isAllowedIncognitoAccess !== 'function') { resolve(true); return; }
      chrome.extension.isAllowedIncognitoAccess((allowed) => resolve(allowed === true));
    } catch { resolve(true); }
  });
}

function blockIncognitoUi() {
  state.incognitoBlocked = true;
  showAlert('Blocked in Incognito — allow it first: open <b>chrome://extensions</b>, click <b>Console Radar</b>, switch on <b>“Allow in Incognito”</b>. <button class="cs-btn small" id="alertAction" type="button">Open extensions</button>');
  const sw = $('enableSwitch');
  if (sw) sw.disabled = true;
}

async function loadTheme() {
  try {
    const stored = await chrome.storage.sync.get({ [THEME_KEY]: 'system' });
    applyTheme(stored[THEME_KEY]);
  } catch { applyTheme('system'); }
}

function applyTheme(theme) {
  const t = normalizeTheme(theme);
  if (t === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
  const sel = $('themeSelect');
  if (sel) sel.value = t;
}

async function saveTheme(theme) {
  applyTheme(theme);
  try { await chrome.storage.sync.set({ [THEME_KEY]: normalizeTheme(theme) }); } catch { /* ignore */ }
}

/* ---------------- persistence ---------------- */

async function loadPersisted() {
  try {
    const local = await chrome.storage.local.get({ [PIN_KEY]: [], [SNAP_KEY]: [] });
    state.pinned = Array.isArray(local[PIN_KEY]) ? local[PIN_KEY].slice(0, 500) : [];
    state.snapshots = Array.isArray(local[SNAP_KEY]) ? local[SNAP_KEY] : [];
  } catch { /* private mode etc. */ }
}

async function savePinned() {
  try { await chrome.storage.local.set({ [PIN_KEY]: state.pinned.slice(0, 500) }); } catch { /* quota */ }
}

async function saveSnapshots() {
  try {
    // Store entries trimmed to keep quota safe (max 20 snaps x 500 entries).
    const trimmed = state.snapshots.slice(0, 20).map((s) => ({ ...s, entries: s.entries.slice(0, 500) }));
    await chrome.storage.local.set({ [SNAP_KEY]: trimmed });
  } catch { /* quota */ }
}

const pinnedIds = () => new Set(state.pinned.map((e) => e.id));

function pinEntry(entry) {
  if (pinnedIds().has(entry.id)) return;
  state.pinned.unshift({ ...entry, pinnedAt: Date.now() });
  void savePinned();
  refresh();
}

function unpinEntry(id) {
  state.pinned = state.pinned.filter((e) => e.id !== id);
  void savePinned();
  refresh();
}

function movePinned(id, dir) {
  const i = state.pinned.findIndex((e) => e.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= state.pinned.length) return;
  const [item] = state.pinned.splice(i, 1);
  state.pinned.splice(j, 0, item);
  void savePinned();
  refresh();
}

/* ---------------- enablement (default OFF) ---------------- */

function renderEnable() {
  const sw = $('enableSwitch');
  const label = $('enableLabel');
  const pill = $('envPill');
  if (sw) sw.checked = state.enabled;
  if (label) {
    label.textContent = state.enabled ? 'On' : 'Off';
    label.classList.toggle('on', state.enabled);
  }
  if (pill) {
    pill.textContent = state.enabled ? 'Monitoring' : 'Off';
    pill.classList.toggle('on', state.enabled);
    pill.classList.toggle('off', !state.enabled);
  }
  const trust = $('trustSite');
  if (trust) trust.checked = state.trusted;
  renderConn();
}

async function fetchState() {
  if (state.tabId == null) return;
  try {
    const res = await chrome.runtime.sendMessage({ type: 'CONSOLE_SCOPE_STATE', tabId: state.tabId });
    if (res && res.ok) {
      state.enabled = res.enabled === true;
      state.host = typeof res.host === 'string' ? res.host : '';
      state.trusted = res.trusted === true;
      if (state.host) $('tabUrl').textContent = state.host + `  ·  tab #${state.tabId}`;
      renderEnable();
    }
  } catch { /* background restarting */ }
}

async function setEnabled(on, trustSite = false) {
  if (state.tabId == null) return;
  if (on && state.incognitoBlocked) {
    blockIncognitoUi();
    renderEnable();
    return;
  }
  let res = null;
  try {
    res = await chrome.runtime.sendMessage({
      type: 'CONSOLE_SCOPE_SET',
      tabId: state.tabId,
      enabled: on,
      trustSite,
      host: state.host
    });
  } catch {
    renderEnable();
    showAlert('Could not reach the extension background — reload it on <b>chrome://extensions</b> (⟳).');
    return;
  }
  if (!res || !res.ok) {
    renderEnable();
    showAlert(state.incognito
      ? 'Could not enable monitoring — Incognito is probably blocking the extension. Turn on <b>“Allow in Incognito”</b> on chrome://extensions.'
      : 'Could not enable monitoring — reload the extension on <b>chrome://extensions</b> (⟳).');
    return;
  }
  if (on) hideAlert();
  state.enabled = res.enabled === true;
  state.trusted = res.trusted === true;
  if (!state.enabled) {
    state.entries = [];
    state.pending = [];
    state.viewingSnapshot = null;
  } else {
    await fetchLogs();
  }
  renderEnable();
  refresh();
}

/* ---------------- counts + side nav ---------------- */

function currentCounts() {
  let errors = 0, warnings = 0, logs = 0, netSent = 0, netReceived = 0;
  for (const e of state.entries) {
    if (e.category === 'error') errors++;
    else if (e.category === 'warning') warnings++;
    else if (e.category === 'network-sent') netSent++;
    else if (e.category === 'network-received') netReceived++;
    else logs++;
  }
  return { total: state.entries.length, errors, warnings, logs, netSent, netReceived, pinned: state.pinned.length };
}

function renderKpis(c) {
  /* The KPI strip was removed from the panel for vertical space — the sidebar
     shows the same live counts and filter actions. */
  const info = $('bufInfo');
  if (info) info.textContent = state.enabled
    ? `Buffer ${c.total} · tab #${state.tabId ?? '—'}${state.trusted ? ' · always-on site' : ''}`
    : 'Monitoring off — enable to start';
  const nl = $('navLockedN');
  if (nl) nl.textContent = String(c.pinned);
  const ns = $('navSnapsN');
  if (ns) ns.textContent = String(state.snapshots.length);
}

function renderSideNav(c) {
  const n = (id) => {
    if (id === 'errors') return c.errors;
    if (id === 'warnings') return c.warnings;
    if (id === 'logs') return c.logs;
    if (id === 'sent') return c.netSent;
    if (id === 'received') return c.netReceived;
    return c.total;
  };
  sideNavEl.innerHTML = '';
  for (const t of TABS) {
    const b = document.createElement('button');
    b.className = 'cs-navbtn';
    b.type = 'button';
    b.dataset.filter = t.id;
    b.setAttribute('aria-selected', String(state.filter === t.id));
    const count = n(t.id);
    b.innerHTML = `${escapeHtml(t.label)}<span class="cs-n${t.id === 'errors' && count > 0 ? ' alert' : ''}">${count}</span>`;
    b.addEventListener('click', () => {
      state.filter = t.id;
      state.lockedOnly = false;
      const lo = $('lockedOnly');
      if (lo) lo.checked = false;
      state.viewingSnapshot = null;
      refresh();
    });
    sideNavEl.appendChild(b);
  }
}

/* ---------------- row rendering ---------------- */

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch { /* ignore */ }
    ta.remove();
  }
}

function prettyBody(s) {
  if (typeof s !== 'string') return s;
  const t = s.trim();
  if (!t.startsWith('{') && !t.startsWith('[')) return s;
  try { return JSON.stringify(JSON.parse(t), null, 2); } catch { return s; }
}

function toCurl(e) {
  const sent = e.direction === 'sent'
    ? e
    : state.entries.find((x) => x.requestId && x.requestId === e.requestId && x.direction === 'sent');
  const src = sent || e;
  const method = String(src.method || 'GET').toUpperCase();
  const url = String(src.url || e.url || '');
  if (!url) return '';
  const q = (s) => String(s).replace(/'/g, `'\\''`);
  const parts = [];
  if (method !== 'GET') parts.push(`-X ${method}`);
  parts.push(`'${q(url)}'`);
  const headers = src.requestHeaders && typeof src.requestHeaders === 'object' ? src.requestHeaders : {};
  for (const [k, v] of Object.entries(headers)) {
    if (v == null || v === '' || String(k).startsWith(':')) continue;
    parts.push(`-H '${q(k)}: ${q(v)}'`);
  }
  const body = typeof src.requestBodyPreview === 'string' ? src.requestBodyPreview : '';
  if (body && method !== 'GET' && !body.startsWith('[')) parts.push(`--data-raw '${q(body)}'`);
  return `curl ${parts.join(' \\\n  ')}`;
}

function canCurl(e) {
  return isNetwork(e) && !!e.url && !!e.method &&
    !String(e.transport || '').includes('websocket') &&
    !['SEND', 'MESSAGE', 'CLOSE', 'ERROR', 'CONNECT'].includes(String(e.method).toUpperCase());
}

function detailHtml(e) {
  const kv = [];
  kv.push(['Type', `${e.kind}${e.transport ? ` · ${e.transport}` : ''}${e.isTopFrame === false ? ' · iframe' : ''}`]);
  if (e.url) kv.push(['URL', String(e.url).slice(0, 2000)]);
  if (e.pageUrl) kv.push(['Page', String(e.pageUrl).slice(0, 1000)]);
  if (e.method) kv.push(['Method', e.method]);
  if (e.status !== undefined) kv.push(['Status', `${e.status}${e.statusText ? ` ${e.statusText}` : ''}`]);
  if (e.durationMs !== undefined) kv.push(['Duration', `${e.durationMs} ms`]);
  kv.push(['Time', e.isoTime || new Date(e.timestamp).toISOString()]);
  if (e.message) kv.push(['Message', String(e.message).slice(0, 3000)]);
  if (e.filename) kv.push(['Location', `${e.filename}${e.lineno != null ? `:${e.lineno}` : ''}${e.colno != null ? `:${e.colno}` : ''}`]);
  if (e.requestId) kv.push(['Request ID', e.requestId]);
  if (e.pinnedAt) kv.push(['Locked at', new Date(e.pinnedAt).toLocaleString()]);
  const kvHtml = kv.map(([k, v]) => `<div class="cs-kv"><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(String(v))}</dd></div>`).join('');
  const sec = (title, body) => body
    ? `<div><h4>${escapeHtml(title)}</h4><pre class="cs-pre">${escapeHtml(String(body).slice(0, 20000))}</pre><div class="cs-copy-row"><button class="cs-btn small" data-copy="${escapeHtml(title)}">Copy ${escapeHtml(title.toLowerCase())}</button></div></div>` : '';
  return `${kvHtml}` +
    sec('Stack trace', e.stack) +
    sec('Sent payload', prettyBody(e.requestBodyPreview)) +
    sec('Received payload', prettyBody(e.responseBodyPreview)) +
    (canCurl(e) ? `<div class="cs-copy-row"><button class="cs-btn small" data-copy="cURL" title="Reproduce this request in a terminal">Copy as cURL</button></div>` : '') +
    (e.args ? sec('Arguments', JSON.stringify(e.args, null, 2).slice(0, 12000)) : '') +
    sec('Full entry JSON', JSON.stringify(e, null, 2).slice(0, 15000));
}

function wireDetailCopy(row, e) {
  row.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const label = btn.dataset.copy;
      const map = {
        'Stack trace': e.stack, 'Sent payload': prettyBody(e.requestBodyPreview),
        'Received payload': prettyBody(e.responseBodyPreview), 'Arguments': e.args ? JSON.stringify(e.args, null, 2) : '',
        'Full entry JSON': JSON.stringify(e, null, 2), 'cURL': canCurl(e) ? toCurl(e) : ''
      };
      void copyText(String(map[label] ?? ''));
      btn.textContent = 'Copied';
      setTimeout(() => { btn.textContent = label === 'cURL' ? 'Copy as cURL' : `Copy ${label.toLowerCase()}`; }, 1200);
    });
  });
}

function makeRow(e, opts = {}) {
  const row = document.createElement('div');
  const pinned = pinnedIds().has(e.id) || opts.forcePinned;
  row.className = `cs-row cat-${String(e.category || 'log').replace(/[^a-z-]/g, '') || 'log'}${pinned ? ' pinned' : ''}`;
  row.dataset.entryId = e.id;
  if (opts.draggable) row.draggable = true;
  const meta = metaOf(e);
  const cat = String(e.category || 'log').replace(/[^a-z-]/g, '') || 'log';
  const filterMap = { error: 'errors', warning: 'warnings', log: 'logs', debug: 'logs', 'network-sent': 'sent', 'network-received': 'received' };
  const filterVal = filterMap[cat] || 'all';
  row.innerHTML =
    `<button class="cs-row-head" type="button">` +
    `<span class="cs-row-top">` +
    `<span class="cs-badge">${escapeHtml(String(badgeLabel(e)).slice(0, 12))}</span>` +
    `<span class="cs-preview" title="${escapeHtml(String(e.preview || '').slice(0, 1000))}">${escapeHtml(String(e.preview || '').slice(0, 400))}</span>` +
    (opts.count && opts.count > 1 ? `<span class="cs-count-badge">×${opts.count}</span>` : '') +
    `<span class="cs-time">${escapeHtml(formatTime(e.timestamp))}</span>` +
    `<span class="cs-row-actions">` +
    `<span class="cs-icon-btn${pinned ? ' active' : ''}" data-act="pin" title="${pinned ? 'Unlock' : 'Lock (keep on clear)'}">${pinned ? '★' : '☆'}</span>` +
    `<span class="cs-icon-btn" data-act="copy" title="Copy preview">⧉</span>` +
    `<span class="cs-icon-btn" data-act="copy-json" title="Copy full JSON">{ }</span>` +
    (cat === 'error' && e.stack ? `<span class="cs-icon-btn" data-act="copy-stack" title="Copy stack trace">S</span>` : '') +
    (canCurl(e) ? `<span class="cs-icon-btn" data-act="curl" title="Copy as cURL">cURL</span>` : '') +
    `<span class="cs-icon-btn" data-act="filter" title="Filter by this type">⊘</span>` +
    `<span class="cs-icon-btn" data-act="ignore" title="Ignore similar entries on this site">🚫</span>` +
    (opts.reorder ? `<span class="cs-icon-btn" data-act="up" title="Move up">↑</span><span class="cs-icon-btn" data-act="down" title="Move down">↓</span>` : '') +
    `</span>` +
    `<span class="cs-chevron">▶</span>` +
    `</span>` +
    (meta.length ? `<span class="cs-row-meta">${meta.map((m) => escapeHtml(m)).join('<span class="cs-meta-sep">·</span>')}</span>` : '') +
    `</button>` +
    `<div class="cs-detail">${detailHtml(e)}${(opts.children || []).map((c) =>
      `<div class="cs-child">${escapeHtml(formatTime(c.timestamp))} — ${escapeHtml(String(c.preview || '').slice(0, 220))}</div>`).join('')}</div>`;

  row.querySelector('.cs-row-head').addEventListener('click', (ev) => {
    if (ev.target.closest('[data-act]')) return;
    row.classList.toggle('open');
  });
  wireDetailCopy(row, e);
  row.querySelectorAll('[data-act]').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const act = btn.dataset.act;
      if (act === 'pin') { pinned ? unpinEntry(e.id) : pinEntry(e); }
      else if (act === 'copy') { void copyText(`${badgeLabel(e)} ${formatTime(e.timestamp)} ${e.preview || ''}`); }
      else if (act === 'copy-json') { void copyText(JSON.stringify(e, null, 2)); }
      else if (act === 'copy-stack') { void copyText(e.stack || ''); }
      else if (act === 'curl') { void copyText(toCurl(e)); }
      else if (act === 'filter') { state.filter = filterVal; refresh(); }
      else if (act === 'ignore') { void ignoreFromEntry(e); }
      else if (act === 'up') movePinned(e.id, -1);
      else if (act === 'down') movePinned(e.id, 1);
    });
  });
  return row;
}

function offEmptyHtml() {
  return `<div class="cs-empty">Monitoring is off — nothing is being captured.<br />Switch monitoring on above, then reload the page to capture from page start.</div>`;
}

function renderPinned() {
  const match = queryMatcher();
  const list = state.pinned.filter((e) =>
    matchesFilter(e, state.filter) && match(e) && (!state.onlyTop || e.isTopFrame !== false));
  $('pinnedLabel').textContent = `Locked (${list.length} of ${state.pinned.length}) — survives clear & reload · drag to reorder`;
  pinnedListEl.innerHTML = '';
  if (list.length === 0) {
    pinnedListEl.innerHTML = `<div class="cs-empty">Nothing locked. Select ☆ on any row to pin it here.</div>`;
    return;
  }
  const frag = document.createDocumentFragment();
  for (const e of list) frag.appendChild(makeRow(e, { forcePinned: true, reorder: true, draggable: true }));
  pinnedListEl.appendChild(frag);

  // drag-to-reorder
  let dragId = null;
  pinnedListEl.querySelectorAll('.cs-row').forEach((row) => {
    row.addEventListener('dragstart', () => { dragId = row.dataset.entryId; });
    row.addEventListener('dragover', (ev) => ev.preventDefault());
    row.addEventListener('drop', (ev) => {
      ev.preventDefault();
      const targetId = row.dataset.entryId;
      if (!dragId || dragId === targetId) return;
      const from = state.pinned.findIndex((x) => x.id === dragId);
      const to = state.pinned.findIndex((x) => x.id === targetId);
      if (from < 0 || to < 0) return;
      const [item] = state.pinned.splice(from, 1);
      state.pinned.splice(to, 0, item);
      void savePinned();
      refresh();
    });
  });
}

function renderStream() {
  if (!state.enabled && !state.viewingSnapshot) {
    listEl.innerHTML = offEmptyHtml();
    return;
  }
  const source = state.viewingSnapshot
    ? (state.snapshots.find((s) => s.id === state.viewingSnapshot)?.entries || [])
    : state.entries;
  if (state.waterfall) { renderWaterfall(source); return; }
  let list = baseVisible(source);
  if (state.lockedOnly) {
    const ids = pinnedIds();
    list = list.filter((e) => ids.has(e.id));
  }
  const ordered = sorted(list).slice(-800);
  if (ordered.length === 0) {
    let msg;
    if (state.viewingSnapshot) msg = 'Snapshot is empty for this filter.';
    else if (state.query || state.lockedOnly || state.filter !== 'all') msg = `No matches${state.query ? ` for “${escapeHtml(state.query)}”` : ''} — clear the search or switch filters.`;
    else msg = 'No entries yet. Interact with the page — console, errors, and fetch/XHR/WebSocket appear here live.';
    listEl.innerHTML = `<div class="cs-empty">${msg}</div>`;
    return;
  }

  const buckets = {};
  for (const g of GROUPS) buckets[g.id] = [];
  for (const e of ordered) buckets[groupOf(e)].push(e);

  listEl.innerHTML = '';
  for (const g of GROUPS) {
    const items = buckets[g.id];
    if (items.length === 0) continue;
    const sec = document.createElement('section');
    sec.className = `cs-group${state.collapsed.has(g.id) ? ' collapsed' : ''}`;
    sec.dataset.group = g.id;
    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'cs-group-head';
    head.setAttribute('aria-expanded', String(!state.collapsed.has(g.id)));
    head.innerHTML =
      `<span class="cs-group-dot"></span>` +
      `<span class="cs-group-label">${escapeHtml(g.label)}</span>` +
      `<span class="cs-group-n">${items.length}</span>` +
      `<span class="cs-group-chevron">▾</span>`;
    head.addEventListener('click', () => {
      const collapsed = sec.classList.toggle('collapsed');
      head.setAttribute('aria-expanded', String(!collapsed));
      if (collapsed) state.collapsed.add(g.id);
      else state.collapsed.delete(g.id);
    });
    const rowsWrap = document.createElement('div');
    rowsWrap.className = 'cs-group-rows';
    const frag = document.createDocumentFragment();
    for (const grp of groupEntries(items)) {
      const rep = state.sort === 'oldest' ? grp.items[0] : grp.items[grp.items.length - 1];
      const orderedChildren = state.sort === 'oldest' ? grp.items : [...grp.items].reverse();
      frag.appendChild(makeRow(rep, {
        count: grp.items.length,
        children: grp.items.length > 1 ? orderedChildren.slice(0, 8) : []
      }));
    }
    rowsWrap.appendChild(frag);
    sec.append(head, rowsWrap);
    listEl.appendChild(sec);
  }
  const scroller = $('mainScroll');
  if (state.autoScroll && scroller) {
    scroller.scrollTop = state.sort === 'newest' ? 0 : scroller.scrollHeight;
  }
}

/* ---------------- waterfall (network timeline) ---------------- */

function waterfallRows(source) {
  const match = queryMatcher();
  const list = source.filter((e) =>
    isNetwork(e) && match(e) && !isIgnored(e) && (!state.onlyTop || e.isTopFrame !== false));
  const byReq = new Map();
  for (const e of list) {
    if (!e.requestId) continue;
    let g = byReq.get(e.requestId);
    if (!g) { g = { sent: null, recv: null, err: null }; byReq.set(e.requestId, g); }
    if (e.kind === 'network-error') { if (!g.err) g.err = e; }
    else if (e.direction === 'sent') { if (!g.sent) g.sent = e; }
    else if (!g.recv) g.recv = e;
  }
  const rows = [];
  for (const g of byReq.values()) {
    const probe = g.sent || g.recv || g.err;
    if (!probe) continue;
    if (String(probe.transport || '').includes('websocket')) continue;
    if (['SEND', 'MESSAGE', 'CLOSE', 'ERROR', 'CONNECT'].includes(String(probe.method || '').toUpperCase())) continue;
    if (!g.sent) {
      const e = g.recv || g.err;
      rows.push({ e, start: e.timestamp, dur: e.durationMs ?? null });
      continue;
    }
    const end = g.recv || g.err;
    const merged = { ...g.sent, ...(g.recv || {}), ...(g.err || {}), id: g.sent.id, timestamp: g.sent.timestamp };
    if (g.err && g.err.message) merged.message = g.err.message;
    const dur = end ? (end.durationMs ?? Math.max(0, end.timestamp - g.sent.timestamp)) : null;
    rows.push({ e: merged, start: g.sent.timestamp, dur });
  }
  for (const e of list) {
    if (e.requestId || e.direction !== 'received' || !e.url) continue;
    rows.push({ e, start: e.timestamp, dur: e.durationMs ?? null });
  }
  rows.sort((a, b) => a.start - b.start);
  return rows;
}

function renderWaterfall(source) {
  const rows = waterfallRows(source);
  listEl.innerHTML = '';
  if (rows.length === 0) {
    listEl.innerHTML = `<div class="cs-empty">Waterfall: no network requests match.<br />Send fetch/XHR from the page, or clear the search.</div>`;
    return;
  }
  const t0 = Math.min(...rows.map((r) => r.start));
  const t1 = Math.max(...rows.map((r) => r.start + (r.dur || 0)));
  const span = Math.max(t1 - t0, 1);
  const frag = document.createDocumentFragment();
  for (const r of rows) {
    const e = r.e;
    const bad = e.category === 'error' || (Number(e.status) || 0) >= 400;
    const pend = r.dur == null;
    const cls = pend ? 'pend' : bad ? 'bad' : (Number(e.status) || 0) >= 300 ? 'redir' : 'ok';
    const left = ((r.start - t0) / span) * 100;
    const width = r.dur != null ? Math.max((r.dur / span) * 100, 0.8) : 1.2;
    const row = document.createElement('div');
    row.className = `cs-row cs-wf cat-${String(e.category || 'log').replace(/[^a-z-]/g, '') || 'log'}${pinnedIds().has(e.id) ? ' pinned' : ''}`;
    row.dataset.entryId = e.id;
    row.innerHTML =
      `<button class="cs-row-head cs-wf-head" type="button">` +
      `<span class="cs-row-top">` +
      `<span class="cs-badge">${escapeHtml(String(badgeLabel(e)).slice(0, 12))}</span>` +
      `<span class="cs-wf-method">${escapeHtml(String(e.method || '').toUpperCase().slice(0, 7))}</span>` +
      `<span class="cs-preview" title="${escapeHtml(String(e.url || '').slice(0, 2000))}">${escapeHtml(String(e.url || '').slice(0, 400))}</span>` +
      `<span class="cs-wf-track"><span class="cs-wf-bar ${cls}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%"></span></span>` +
      `<span class="cs-wf-dur">${r.dur != null ? `${r.dur} ms` : 'pending'}</span>` +
      `<span class="cs-row-actions">` +
      `<span class="cs-icon-btn${pinnedIds().has(e.id) ? ' active' : ''}" data-act="pin" title="Lock (keep on clear)">${pinnedIds().has(e.id) ? '★' : '☆'}</span>` +
      `<span class="cs-icon-btn" data-act="copy" title="Copy preview">⧉</span>` +
      `<span class="cs-icon-btn" data-act="copy-json" title="Copy full JSON">{ }</span>` +
      (canCurl(e) ? `<span class="cs-icon-btn" data-act="curl" title="Copy as cURL">cURL</span>` : '') +
      `<span class="cs-icon-btn" data-act="ignore" title="Ignore similar entries on this site">🚫</span>` +
      `</span>` +
      `<span class="cs-chevron">▶</span>` +
      `</span>` +
      `</button>` +
      `<div class="cs-detail">${detailHtml(e)}</div>`;
    row.querySelector('.cs-row-head').addEventListener('click', (ev) => {
      if (ev.target.closest('[data-act]')) return;
      row.classList.toggle('open');
    });
    wireDetailCopy(row, e);
    row.querySelectorAll('[data-act]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const act = btn.dataset.act;
        if (act === 'pin') { pinnedIds().has(e.id) ? unpinEntry(e.id) : pinEntry(e); }
        else if (act === 'copy') { void copyText(`${badgeLabel(e)} ${formatTime(e.timestamp)} ${e.preview || ''}`); }
        else if (act === 'copy-json') { void copyText(JSON.stringify(e, null, 2)); }
        else if (act === 'curl') { void copyText(toCurl(e)); }
        else if (act === 'ignore') { void ignoreFromEntry(e); }
      });
    });
    frag.appendChild(row);
  }
  listEl.appendChild(frag);
  const scroller = $('mainScroll');
  if (state.autoScroll && scroller) scroller.scrollTop = 0;
}

/* ---------------- ignore rules (site drawer) ---------------- */

async function ignoreFromEntry(e) {
  const suggestion = escapeRe(String(e.preview || e.message || e.url || '').slice(0, 80));
  const pat = prompt('Hide entries matching this regex (case-insensitive):', suggestion);
  if (pat == null) return;
  const trimmed = pat.trim();
  if (!trimmed) return;
  try { new RegExp(trimmed); } catch { showAlert('Invalid regex — nothing was added.'); return; }
  if (!state.host) { showAlert('Cannot determine this site’s host — add a global rule on the Options page instead.'); return; }
  const sites = { ...(state.ignore.sites || {}) };
  const list = Array.isArray(sites[state.host]) ? sites[state.host] : [];
  if (!list.includes(trimmed)) sites[state.host] = [...list, trimmed.slice(0, 300)];
  state.ignore = { global: state.ignore.global || [], sites };
  await saveIgnoreRules();
  renderIgnoreList();
  refresh();
}

function renderIgnoreList() {
  const hostEl = $('ignoreHost');
  if (hostEl) hostEl.textContent = state.host || 'this site';
  const n = $('navIgnoreN');
  const global = state.ignore.global || [];
  const site = (state.ignore.sites && state.ignore.sites[state.host]) || [];
  if (n) n.textContent = String(global.length + site.length);
  const box = $('ignoreList');
  if (!box) return;
  box.innerHTML = '';
  if (global.length === 0 && site.length === 0) {
    box.innerHTML = `<div class="cs-empty">No ignore rules yet. Add a regex above, or click 🚫 on a noisy row to suppress it.</div>`;
    return;
  }
  const addSection = (title, arr, kind) => {
    if (arr.length === 0) return;
    const h = document.createElement('div');
    h.className = 'cs-section-label';
    h.textContent = title;
    box.appendChild(h);
    for (const pat of arr) {
      const row = document.createElement('div');
      row.className = 'cs-ignore-row';
      const code = document.createElement('code');
      code.className = 'cs-ignore-pat';
      code.textContent = pat;
      code.title = pat;
      const rm = document.createElement('button');
      rm.className = 'cs-btn small danger';
      rm.type = 'button';
      rm.textContent = 'Remove';
      rm.addEventListener('click', async () => {
        if (kind === 'global') {
          state.ignore.global = (state.ignore.global || []).filter((p) => p !== pat);
        } else {
          const sites = { ...(state.ignore.sites || {}) };
          sites[state.host] = (sites[state.host] || []).filter((p) => p !== pat);
          if (sites[state.host].length === 0) delete sites[state.host];
          state.ignore.sites = sites;
        }
        await saveIgnoreRules();
        renderIgnoreList();
        refresh();
      });
      row.append(code, rm);
      box.appendChild(row);
    }
  };
  addSection(`Global rules (${global.length})`, global, 'global');
  addSection(`${state.host || 'This site'} (${site.length})`, site, 'site');
}

/* ---------------- multi-tab dashboard ---------------- */

async function renderDashboard() {
  const box = $('dashList');
  if (!box) return;
  let tabs = [];
  try {
    const res = await chrome.runtime.sendMessage({ type: 'CONSOLE_SCOPE_DASHBOARD' });
    if (res && res.ok) tabs = Array.isArray(res.tabs) ? res.tabs : [];
  } catch { /* background restarting */ }
  const n = $('navTabsN');
  if (n) n.textContent = String(tabs.length);
  if (tabs.length === 0) {
    box.innerHTML = `<div class="cs-empty">No monitored tabs — switch monitoring on for a tab first.</div>`;
    return;
  }
  box.innerHTML = '';
  for (const t of tabs) {
    const c = t.counts || {};
    const row = document.createElement('div');
    row.className = `cs-dash-row${t.tabId === state.tabId ? ' current' : ''}`;
    row.innerHTML =
      `<span class="cs-dash-dot${t.enabled ? ' on' : ''}" title="${t.enabled ? 'monitoring on' : 'monitoring off'}"></span>` +
      `<div class="cs-dash-info"><div class="cs-dash-title">${escapeHtml(t.title || `tab #${t.tabId}`)}</div>` +
      `<div class="cs-dash-url">${escapeHtml(String(t.url || '').replace(/^https?:\/\//, '').slice(0, 140))}</div></div>` +
      `<span class="cs-count err">E ${c.errors || 0}</span>` +
      `<span class="cs-count warn">W ${c.warnings || 0}</span>` +
      `<span class="cs-count info">L ${c.logs || 0}</span>` +
      `<span class="cs-count sent">S ${c.netSent || 0}</span>` +
      `<span class="cs-count recv">R ${c.netReceived || 0}</span>`;
    const btn = document.createElement('button');
    btn.className = 'cs-btn small';
    btn.type = 'button';
    btn.textContent = t.tabId === state.tabId ? 'Current' : 'View';
    btn.disabled = t.tabId === state.tabId;
    btn.addEventListener('click', () => void openTabView(t));
    row.appendChild(btn);
    box.appendChild(row);
  }
}

async function openTabView(t) {
  if (state.standalone) {
    location.href = chrome.runtime.getURL(`panel.html?tab=${t.tabId}`);
    return;
  }
  let devtools = false;
  try { devtools = !!(chrome.devtools && chrome.devtools.inspectedWindow); } catch { devtools = false; }
  if (devtools) {
    void chrome.tabs.create({ url: chrome.runtime.getURL(`panel.html?tab=${t.tabId}`) }).catch(() => {});
    return;
  }
  state.tabId = t.tabId;
  state.tabUrl = t.url || '';
  state.entries = [];
  state.pending = [];
  state.viewingSnapshot = null;
  await fetchState();
  await fetchLogs();
  refresh();
  renderDashboard();
}

function renderConn() {
  const dot = $('connDot');
  const txt = $('connState');
  let mode = 'off';
  let label = 'off — enable to start';
  if (state.viewingSnapshot) { mode = 'snapshot'; label = 'viewing snapshot'; }
  else if (!state.enabled) { mode = 'off'; label = 'off — enable to start'; }
  else if (state.paused) { mode = 'paused'; label = `paused · ${state.pending.length} held`; }
  else { mode = 'on'; label = `live · ${state.entries.length} events`; }
  if (dot) dot.className = `cs-status-dot${mode === 'on' ? ' on' : ''}`;
  if (txt) txt.textContent = label;
}

function renderPaused() {
  const banner = $('pausedBanner');
  const btn = $('pauseBtn');
  if (state.viewingSnapshot) {
    const snap = state.snapshots.find((s) => s.id === state.viewingSnapshot);
    banner.classList.add('show');
    banner.innerHTML = `Viewing snapshot “${escapeHtml(snap?.name || '')}” — <button class="cs-btn small" id="backLive">Back to live</button>`;
    $('backLive').addEventListener('click', () => { state.viewingSnapshot = null; refresh(); });
    btn.textContent = 'Paused view';
    btn.setAttribute('aria-pressed', 'true');
    renderConn();
    return;
  }
  if (state.paused) {
    banner.classList.add('show');
    banner.textContent = `Capture paused — ${state.pending.length} new event(s) held. Resume to merge.`;
    btn.textContent = `Resume (${state.pending.length})`;
    btn.setAttribute('aria-pressed', 'true');
  } else {
    banner.classList.remove('show');
    banner.innerHTML = '';
    btn.textContent = 'Pause';
    btn.setAttribute('aria-pressed', 'false');
  }
  renderConn();
}

function refresh() {
  const c = currentCounts();
  renderKpis(c);
  renderSideNav(c);
  renderPinned();
  renderStream();
  renderPaused();
  renderSnapList();
  renderIgnoreList();
}

/* ---------------- exporters ---------------- */

function visibleForExport() {
  const source = state.viewingSnapshot
    ? (state.snapshots.find((s) => s.id === state.viewingSnapshot)?.entries || [])
    : [...state.pinned, ...state.entries];
  let list = baseVisible(source);
  if (state.lockedOnly) {
    const ids = pinnedIds();
    list = list.filter((e) => ids.has(e.id));
  }
  return sorted(list);
}

function toCsv(entries) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = 'timestamp,isoTime,category,kind,level,method,status,durationMs,url,message,preview,pinned';
  const lines = entries.map((e) => [e.timestamp, e.isoTime, e.category, e.kind, e.level || '', e.method || '',
    e.status ?? '', e.durationMs ?? '', e.url || e.pageUrl || '',
    (e.message || '').replace(/\r?\n/g, ' '), (e.preview || '').replace(/\r?\n/g, ' '),
    pinnedIds().has(e.id) ? 'yes' : 'no'].map(esc).join(','));
  return [header, ...lines].join('\n');
}

function toTxt(entries) {
  const titles = { errors: 'ERRORS', warnings: 'WARNINGS', logs: 'LOGS & INFO', network: 'NETWORK' };
  const lines = [
    'Console Radar report',
    `Exported ${new Date().toISOString()} · ${entries.length} entries · filter ${state.filter}${state.host ? ` · ${state.host}` : ''}`,
    ''
  ];
  for (const g of ['errors', 'warnings', 'logs', 'network']) {
    const items = entries.filter((e) => groupOf(e) === g);
    if (items.length === 0) continue;
    const title = titles[g];
    lines.push(`---- ${title} (${items.length}) ${'-'.repeat(Math.max(4, 46 - title.length - String(items.length).length))}`);
    lines.push('');
    for (const e of items) {
      lines.push(`[${e.isoTime || new Date(e.timestamp).toISOString()}] [${badgeLabel(e)}] ${e.preview || ''}`);
      if (e.url) lines.push(`         url: ${e.url}`);
      if (e.status !== undefined && e.status !== null && e.status !== '') {
        lines.push(`         status: ${e.status}${e.statusText ? ` ${e.statusText}` : ''}${e.durationMs != null ? ` · ${e.durationMs} ms` : ''}`);
      }
      if (e.stack) for (const l of String(e.stack).split('\n')) lines.push(`         ${l}`);
      lines.push('');
    }
  }
  return lines.join('\n');
}

function toMarkdown(entries) {
  const titles = { errors: 'Errors', warnings: 'Warnings', logs: 'Logs & info', network: 'Network' };
  const counts = { errors: 0, warnings: 0, logs: 0, network: 0 };
  for (const e of entries) counts[groupOf(e)] = (counts[groupOf(e)] || 0) + 1;
  const out = [
    '# Console Radar report', '',
    `**Exported:** ${new Date().toISOString()} · **Entries:** ${entries.length} · **Filter:** \`${state.filter}\`${state.host ? ` · **Site:** \`${state.host}\`` : ''}`,
    '', '| Category | Count |', '| --- | ---: |'
  ];
  for (const g of ['errors', 'warnings', 'logs', 'network']) out.push(`| ${titles[g]} | ${counts[g] || 0} |`);
  out.push('');
  for (const g of ['errors', 'warnings', 'logs', 'network']) {
    const items = entries.filter((e) => groupOf(e) === g);
    if (items.length === 0) continue;
    out.push(`---`, '', `## ${titles[g]} (${items.length})`, '');
    for (const e of items.slice(0, 500)) {
      out.push(`### \`${badgeLabel(e)}\` ${(e.preview || '(no preview)').replace(/`/g, "'").slice(0, 180)}`, '');
      out.push(`- \`${e.isoTime || new Date(e.timestamp).toISOString()}\``);
      if (e.url) out.push(`- url: \`${String(e.url).slice(0, 300)}\``);
      if (e.status !== undefined && e.status !== null && e.status !== '') out.push(`- status: \`${e.status}${e.statusText ? ` ${e.statusText}` : ''}\``);
      if (e.stack) out.push('', '```', String(e.stack).slice(0, 3000), '```');
      out.push('');
    }
  }
  return out.join('\n');
}

/* ---- category picker + report data ---- */

const FILTER_GROUPS = { errors: ['errors'], warnings: ['warnings'], logs: ['logs'], sent: ['network'], received: ['network'] };

function selectedExportEntries() {
  const cats = new Set([...document.querySelectorAll('#exportMenu .exp-cat:checked')].map((c) => c.value));
  return visibleForExport().filter((e) => cats.has(groupOf(e)));
}

function syncExportCats() {
  const only = FILTER_GROUPS[state.filter] || null;
  document.querySelectorAll('#exportMenu .exp-cat').forEach((c) => { c.checked = !only || only.includes(c.value); });
}

function slimEntry(e) {
  return {
    t: e.timestamp,
    label: badgeLabel(e),
    group: groupOf(e),
    msg: String(e.preview || e.message || '').slice(0, 2000),
    url: e.url || '',
    src: sourceOf(e),
    method: e.method || '',
    status: e.status,
    statusText: e.statusText || '',
    dur: e.durationMs,
    top: e.isTopFrame,
    stack: e.stack ? String(e.stack).slice(0, 4000) : ''
  };
}

function reportData(entries) {
  return {
    site: state.host || '',
    url: $('tabUrl').textContent || '',
    filter: state.filter,
    tabId: state.tabId,
    exportedAt: Date.now(),
    total: entries.length,
    entries: entries.slice(0, 2000).map(slimEntry)
  };
}

async function openReport(entries) {
  try {
    await chrome.storage.session.set({ reportData: reportData(entries) });
    await chrome.tabs.create({ url: chrome.runtime.getURL('report.html') });
  } catch {
    download(`console-radar-tab-${state.tabId ?? 'snap'}.html`, window.CRReport.buildDocument(reportData(entries)), 'text/html');
  }
}

function download(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function doExport(fmt) {
  const entries = selectedExportEntries();
  const base = `console-radar-tab-${state.tabId ?? 'snap'}-${state.filter}`;
  if (fmt === 'pdf') { void openReport(entries); return; }
  if (fmt === 'json') download(`${base}.json`, JSON.stringify(entries, null, 2), 'application/json');
  else if (fmt === 'csv') download(`${base}.csv`, toCsv(entries), 'text/csv');
  else if (fmt === 'txt') download(`${base}.txt`, toTxt(entries), 'text/plain');
  else if (fmt === 'md') download(`${base}.md`, toMarkdown(entries), 'text/markdown');
  else download(`${base}.html`, window.CRReport.buildDocument(reportData(entries)), 'text/html');
}

/* ---------------- snapshots ---------------- */

function renderSnapList() {
  const box = $('snapList');
  if (state.snapshots.length === 0) {
    box.innerHTML = `<div class="cs-empty">No snapshots yet. Filter the stream, then “Save current view”.</div>`;
    return;
  }
  box.innerHTML = '';
  for (const s of state.snapshots) {
    const row = document.createElement('div');
    row.className = 'cs-snap-row';
    const color = /^#[0-9a-f]{6}$/i.test(s.color || '') ? s.color : '#2459e0';
    row.innerHTML =
      `<span class="cs-snap-swatch" style="background:${color}" title="Snapshot color"></span>` +
      `<div style="flex:1;min-width:0"><div class="cs-snap-name">${escapeHtml(s.name)}</div><div class="cs-snap-meta">${s.count} entries · ${escapeHtml(new Date(s.createdAt).toLocaleString())} · ${escapeHtml((s.tabUrl || '').slice(0, 80))}</div></div>`;
    const mk = (label, title) => {
      const b = document.createElement('button');
      b.className = 'cs-btn small';
      b.textContent = label;
      b.title = title;
      return b;
    };
    const rename = mk('Rename', 'Rename this snapshot');
    const recolor = mk('Color', 'Change this snapshot color');
    const view = mk('View', 'Load snapshot into the stream');
    const dl = mk('JSON', 'Download snapshot as JSON');
    const del = mk('Delete', 'Delete snapshot');
    rename.addEventListener('click', async () => {
      const name = prompt('Snapshot name', s.name);
      if (name == null) return;
      const trimmed = name.trim();
      if (!trimmed) return;
      s.name = trimmed.slice(0, 80);
      await saveSnapshots();
      refresh();
    });
    recolor.addEventListener('click', async () => {
      const input = document.createElement('input');
      input.type = 'color';
      input.value = color;
      input.addEventListener('input', () => {
        s.color = input.value;
        row.querySelector('.cs-snap-swatch').style.background = input.value;
      });
      input.addEventListener('change', async () => { await saveSnapshots(); });
      input.click();
    });
    view.addEventListener('click', () => { state.viewingSnapshot = s.id; state.paused = false; refresh(); });
    dl.addEventListener('click', () => download(`snapshot-${s.id}.json`, JSON.stringify(s.entries, null, 2), 'application/json'));
    del.addEventListener('click', async () => {
      state.snapshots = state.snapshots.filter((x) => x.id !== s.id);
      if (state.viewingSnapshot === s.id) state.viewingSnapshot = null;
      await saveSnapshots();
      refresh();
    });
    row.append(rename, recolor, view, dl, del);
    box.appendChild(row);
  }
}

async function saveCurrentSnapshot() {
  const nameInput = $('snapName');
  const colorInput = $('snapColor');
  const name = nameInput.value.trim() || `${state.filter} — ${new Date().toLocaleString()}`;
  const entries = visibleForExport().slice(0, 500);
  const snap = {
    id: `snap-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    name: name.slice(0, 80),
    color: colorInput && /^#[0-9a-f]{6}$/i.test(colorInput.value) ? colorInput.value : '#2459e0',
    createdAt: Date.now(),
    tabId: state.tabId,
    tabUrl: state.host || '',
    filter: state.filter,
    count: entries.length,
    entries
  };
  state.snapshots.unshift(snap);
  state.snapshots = state.snapshots.slice(0, 20);
  nameInput.value = '';
  await saveSnapshots();
  refresh();
}

/* ---------------- data flow ---------------- */

async function fetchLogs() {
  if (state.tabId == null || state.viewingSnapshot) return;
  try {
    const res = await chrome.runtime.sendMessage({ type: 'CONSOLE_SCOPE_GET', tabId: state.tabId, limit: 1000 });
    if (res && res.ok) {
      state.enabled = res.enabled === true;
      state.entries = Array.isArray(res.entries) ? res.entries : [];
      renderEnable();
      refresh();
    }
  } catch { /* DevTools survives background restarts via next poll */ }
}

function onNewEntry(entry) {
  if (!state.enabled) return;
  if (state.paused || state.viewingSnapshot) {
    state.pending.push(entry);
    renderPaused();
    return;
  }
  state.entries.push(entry);
  if (state.entries.length > 5000) state.entries.splice(0, state.entries.length - 5000);
  refresh();
}

chrome.runtime.onMessage.addListener((msg) => {
  try {
    if (msg && msg.type === 'CONSOLE_SCOPE_NEW' && msg.tabId === state.tabId && msg.entry) onNewEntry(msg.entry);
    if (msg && msg.type === 'CONSOLE_SCOPE_NEW' && state.dashOpen) void renderDashboard();
  } catch { /* ignore */ }
});

chrome.storage.onChanged.addListener((changes, area) => {
  try {
    if (area === 'sync' && changes[IGNORE_KEY]) void loadIgnoreRules().then(() => refresh());
  } catch { /* ignore */ }
});

/* ---------------- wiring ---------------- */

$('search').addEventListener('input', (e) => { state.query = e.target.value.trim(); state.viewingSnapshot = null; renderStream(); renderPaused(); });
$('regexMode').addEventListener('change', (e) => { state.regexMode = e.target.checked; renderStream(); });
$('sortSelect').addEventListener('change', (e) => { state.sort = e.target.value; renderStream(); });
$('onlyTop').addEventListener('change', (e) => { state.onlyTop = e.target.checked; renderStream(); renderPinned(); });
$('lockedOnly').addEventListener('change', (e) => { state.lockedOnly = e.target.checked; renderStream(); });
$('groupSimilar').addEventListener('change', (e) => { state.groupSimilar = e.target.checked; renderStream(); });
$('autoScroll').addEventListener('change', (e) => { state.autoScroll = e.target.checked; });
$('themeSelect').addEventListener('change', (e) => void saveTheme(e.target.value));

$('enableSwitch').addEventListener('change', (e) => void setEnabled(e.target.checked, $('trustSite')?.checked === true));
$('trustSite').addEventListener('change', async (e) => {
  if (state.tabId == null) return;
  if (e.target.checked) {
    await setEnabled(state.enabled, true);
  } else if (state.host) {
    await chrome.runtime.sendMessage({ type: 'CONSOLE_SCOPE_UNTRUST', host: state.host }).catch(() => {});
    state.trusted = false;
    renderEnable();
  }
});
$('reloadBtn').addEventListener('click', () => {
  try {
    if (chrome.devtools?.inspectedWindow) chrome.devtools.inspectedWindow.reload();
    else if (state.tabId != null) chrome.tabs.reload(state.tabId).catch(() => {});
  } catch { /* ignore */ }
});

$('navLocked').addEventListener('click', () => {
  state.lockedOnly = !state.lockedOnly;
  $('lockedOnly').checked = state.lockedOnly;
  $('navLocked').setAttribute('aria-selected', String(state.lockedOnly));
  renderStream();
});
$('navSnaps').addEventListener('click', () => $('snapDrawer').classList.toggle('show'));
$('navTabs').addEventListener('click', () => {
  const show = $('dashDrawer').classList.toggle('show');
  state.dashOpen = show;
  $('navTabs').setAttribute('aria-selected', String(show));
  if (show) void renderDashboard();
});
$('navIgnore').addEventListener('click', () => {
  const show = $('ignoreDrawer').classList.toggle('show');
  $('navIgnore').setAttribute('aria-selected', String(show));
  if (show) renderIgnoreList();
});
$('addIgnore').addEventListener('click', async () => {
  const input = $('ignorePat');
  const trimmed = (input?.value || '').trim();
  if (!trimmed) return;
  try { new RegExp(trimmed); } catch { showAlert('Invalid regex — not added.'); return; }
  if (!state.host) { showAlert('Cannot determine this site’s host — add global rules in Options instead.'); return; }
  const sites = { ...(state.ignore.sites || {}) };
  const list = Array.isArray(sites[state.host]) ? sites[state.host] : [];
  if (!list.includes(trimmed)) sites[state.host] = [...list, trimmed.slice(0, 300)];
  state.ignore = { global: state.ignore.global || [], sites };
  await saveIgnoreRules();
  if (input) input.value = '';
  renderIgnoreList();
  refresh();
});
$('openIgnoreOptions').addEventListener('click', () => {
  try {
    if (chrome.runtime.openOptionsPage) void chrome.runtime.openOptionsPage();
    else void chrome.tabs.create({ url: chrome.runtime.getURL('options.html') });
  } catch { /* ignore */ }
});
$('wfBtn').addEventListener('click', () => {
  state.waterfall = !state.waterfall;
  $('wfBtn').setAttribute('aria-pressed', String(state.waterfall));
  renderStream();
});

$('pauseBtn').addEventListener('click', () => {
  if (state.viewingSnapshot) { state.viewingSnapshot = null; refresh(); return; }
  state.paused = !state.paused;
  if (!state.paused && state.pending.length > 0) {
    state.entries.push(...state.pending);
    if (state.entries.length > 5000) state.entries.splice(0, state.entries.length - 5000);
    state.pending = [];
  }
  refresh();
});

$('clearBtn').addEventListener('click', async () => {
  if (state.tabId != null && !state.viewingSnapshot) {
    await chrome.runtime.sendMessage({ type: 'CONSOLE_SCOPE_CLEAR', tabId: state.tabId }).catch(() => {});
  }
  state.entries = [];
  state.pending = [];
  state.viewingSnapshot = null;
  refresh();
});

$('clearPins').addEventListener('click', async () => {
  state.pinned = [];
  await savePinned();
  refresh();
});

/* Export menu: category checkboxes + format buttons */
const exportMenu = $('exportMenu');
function closeExportMenu() {
  exportMenu.classList.remove('open');
  $('exportBtn').setAttribute('aria-expanded', 'false');
}
$('exportBtn').addEventListener('click', (ev) => {
  ev.stopPropagation();
  const willOpen = !exportMenu.classList.contains('open');
  if (willOpen) syncExportCats();
  exportMenu.classList.toggle('open', willOpen);
  $('exportBtn').setAttribute('aria-expanded', String(willOpen));
});
exportMenu.addEventListener('click', (ev) => {
  ev.stopPropagation();
  const item = ev.target.closest('[data-fmt]');
  if (item) { doExport(item.dataset.fmt); closeExportMenu(); }
});
document.addEventListener('click', closeExportMenu);

/* Sidebar collapse (persisted) */
const SIDE_KEY = 'cs_side_collapsed';
function applySide(collapsed) {
  document.querySelector('.cs-app').classList.toggle('side-collapsed', collapsed);
  const b = $('sideToggle');
  b.setAttribute('aria-expanded', String(!collapsed));
  b.textContent = collapsed ? '»' : '«';
  b.title = collapsed ? 'Show sidebar' : 'Hide sidebar';
}
$('sideToggle').addEventListener('click', async () => {
  const collapsed = !document.querySelector('.cs-app').classList.contains('side-collapsed');
  applySide(collapsed);
  try { await chrome.storage.sync.set({ [SIDE_KEY]: collapsed }); } catch { /* ignore */ }
});

$('snapBtn').addEventListener('click', () => $('snapDrawer').classList.toggle('show'));
$('popBtn').addEventListener('click', async () => {
  if (state.standalone) {
    let closed = false;
    try {
      const tab = await chrome.tabs.getCurrent();
      if (tab && tab.id != null) {
        closed = true;
        chrome.tabs.remove(tab.id).catch(() => {});
      }
    } catch { /* ignore */ }
    try {
      if (chrome.action && typeof chrome.action.openPopup === 'function') {
        await chrome.action.openPopup();
      }
    } catch { /* popup not available in this context */ }
    if (!closed) { try { window.close(); } catch { /* ignore */ } }
    return;
  }
  if (state.tabId == null) return;
  void chrome.tabs.create({ url: chrome.runtime.getURL(`panel.html?tab=${state.tabId}`) });
});
$('saveSnap').addEventListener('click', () => void saveCurrentSnapshot());

/* Keyboard: "/" focuses search from anywhere outside a field. */
document.addEventListener('keydown', (e) => {
  try {
    if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) {
      e.preventDefault();
      const s = $('search');
      if (s) s.focus();
    }
  } catch { /* ignore */ }
});

/* ---------------- boot ---------------- */

/* Standalone mode: opened as a normal tab via "Full view" (panel.html?tab=<id>)
   — gets the full browser-window height instead of the DevTools pane. */
const standaloneTab = Number(new URLSearchParams(location.search).get('tab'));
if (Number.isFinite(standaloneTab) && standaloneTab > 0) {
  state.standalone = true;
  state.tabId = standaloneTab;
  const pb = $('popBtn');
  if (pb) { pb.textContent = 'Back to panel «'; pb.title = 'Reopen the extension panel and close this full view'; }
} else {
  try { state.tabId = chrome.devtools.inspectedWindow.tabId; } catch { state.tabId = null; }
}

(async () => {
  if (state.tabId != null) {
    try {
      const tab = await chrome.tabs.get(state.tabId);
      state.incognito = !!(tab && tab.incognito);
      if (state.incognito && !(await isAllowedIncognito())) blockIncognitoUi();
    } catch { /* tab may be gone */ }
  }
  await loadTheme();
  await loadPersisted();
  await loadIgnoreRules();
  try { const s = await chrome.storage.sync.get({ [SIDE_KEY]: false }); applySide(!!s[SIDE_KEY]); } catch { /* ignore */ }
  refresh();
  await fetchState();
  await fetchLogs();
  void renderDashboard();
  setInterval(async () => {
    if (!state.viewingSnapshot) {
      if (!state.enabled) await fetchState();
      await fetchLogs();
    }
    if (state.dashOpen) void renderDashboard();
  }, 3000);
})();
