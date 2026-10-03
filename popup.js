/**
 * console-radar / popup.js — enterprise companion popup.
 * DEFAULT-OFF monitoring with an explicit enable switch, lock (pin), sort,
 * grouping, pause, and multi-format export.
 */

const TABS = [
  { id: 'all', label: 'All' },
  { id: 'errors', label: 'Errors' },
  { id: 'warnings', label: 'Warnings' },
  { id: 'logs', label: 'Logs' },
  { id: 'sent', label: 'Sent' },
  { id: 'received', label: 'Received' }
];

const THEMES = ['system', 'enterprise', 'enterprise-dark', 'contrast'];
const PIN_KEY = 'cs_pinned_v1';
const THEME_KEY = 'cs_theme';
const IGNORE_KEY = 'cs_ignore_v1';

function normalizeTheme(t) {
  if (THEMES.includes(t)) return t;
  if (t === 'dark' || t === 'dracula' || t === 'nord') return 'enterprise-dark';
  if (t === 'light') return 'enterprise';
  return 'system';
}

const state = {
  tabId: null,
  tabUrl: '',
  host: '',
  enabled: false,   // capture is OFF until the user opts in
  trusted: false,
  entries: [],
  pinned: [],
  filter: 'all',
  query: '',
  sort: 'newest',
  lockedOnly: false,
  groupSimilar: true,
  autoScroll: true,
  paused: false,
  pending: [],
  collapsed: new Set(),   // collapsed stream sections (errors/warnings/logs/network)
  incognito: false,
  incognitoBlocked: false,
  waterfall: false,       // network timeline view
  dashOpen: false,        // monitored-tabs dashboard drawer
  dashTimer: null,
  ignore: { global: [], sites: {} },
  compiledIgnores: []
};

const $ = (id) => document.getElementById(id);
const listEl = $('list');
const pinnedListEl = $('pinnedList');
const tabsEl = $('tabs');
const countsEl = $('counts');
const meterEl = $('meter');
const searchEl = $('search');

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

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

function matchesFilter(e, filter) {
  switch (filter) {
    case 'errors': return e.category === 'error' || e.kind === 'network-error' || e.kind === 'resource-error';
    case 'warnings': return e.category === 'warning';
    case 'logs': return e.category === 'log' || e.category === 'info' || e.category === 'debug';
    case 'sent': return e.direction === 'sent' && String(e.kind || '').startsWith('network');
    case 'received': return e.direction === 'received' && (String(e.kind || '').startsWith('network') || e.kind === 'resource-error');
    default: return true;
  }
}

function isNetwork(e) {
  return String(e.kind || '').startsWith('network') || e.kind === 'resource-error';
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

function matchQuery(e) {
  const q = state.query;
  if (!q) return true;
  if (q.startsWith('/') && q.length > 2) {
    try {
      return new RegExp(q.replace(/^\/(.*)\/?$/, '$1'), 'i').test(hay(e));
    } catch { /* fall through */ }
  }
  const h = hay(e).toLowerCase();
  return q.toLowerCase().split(/\s+/).every((t) => h.includes(t));
}

function hay(e) {
  return [e.preview, e.message, e.url, e.pageUrl, e.stack, e.requestBodyPreview, e.responseBodyPreview, e.status, e.method]
    .filter(Boolean).map(String).join('\n');
}

/* ignore rules */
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
  recompileIgnores();
}

function recompileIgnores() {
  const site = (state.ignore.sites && state.ignore.sites[state.host]) || [];
  state.compiledIgnores = compilePatterns([...(state.ignore.global || []), ...site]);
}

function sorted(list) {
  const arr = [...list];
  if (state.sort === 'oldest') arr.sort((a, b) => a.timestamp - b.timestamp);
  else if (state.sort === 'severity') arr.sort((a, b) => severityRank(a) - severityRank(b) || b.timestamp - a.timestamp);
  else arr.sort((a, b) => b.timestamp - a.timestamp);
  return arr;
}

function grouped(list) {
  if (!state.groupSimilar) return list.map((e) => ({ items: [e], key: e.id }));
  const map = new Map();
  for (const e of list) {
    const norm = String(e.preview || e.message || '').replace(/\d{2,}|\b0x[0-9a-f]+\b/gi, '#').slice(0, 120);
    const key = `${e.category}|${e.kind}|${norm}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(e);
  }
  return [...map.entries()].map(([key, items]) => ({ key, items }));
}

/* theme */
function applyTheme(t) {
  const theme = normalizeTheme(t);
  if (theme === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', theme);
  $('themeSelect').value = theme;
}

/* notices + incognito */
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

/* pins */
const pinnedIds = () => new Set(state.pinned.map((e) => e.id));
async function persistPins() {
  try { await chrome.storage.local.set({ [PIN_KEY]: state.pinned.slice(0, 500) }); } catch { /* ignore */ }
}

/* enablement (default OFF) */
function hostOf(url) {
  try {
    const u = new URL(String(url || ''));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.hostname.toLowerCase();
  } catch { return ''; }
}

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
  const dot = $('connDot');
  const cs = $('connState');
  if (dot) dot.className = `cs-status-dot${state.enabled && !state.paused ? ' on' : ''}`;
  if (cs) cs.textContent = !state.enabled ? 'off — enable to start' : (state.paused ? `paused · ${state.pending.length} held` : `live · ${state.entries.length} events`);
}

async function fetchState() {
  if (state.tabId == null) return;
  try {
    const res = await chrome.runtime.sendMessage({ type: 'CONSOLE_SCOPE_STATE', tabId: state.tabId, url: state.tabUrl });
    if (res && res.ok) {
      state.enabled = res.enabled === true;
      state.trusted = res.trusted === true;
      if (res.host) state.host = res.host;
      recompileIgnores();
      renderEnable();
    }
  } catch { /* ignore */ }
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
      type: 'CONSOLE_SCOPE_SET', tabId: state.tabId, enabled: on, trustSite, host: state.host || hostOf(state.tabUrl)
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
  if (!state.enabled) { state.entries = []; state.pending = []; }
  else await loadLogs();
  renderEnable();
  refresh();
}

/* counts */
function counts() {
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

function renderCounts(c) {
  countsEl.innerHTML =
    `<span class="cs-count err">Errors ${c.errors}</span>` +
    `<span class="cs-count warn">Warnings ${c.warnings}</span>` +
    `<span class="cs-count info">Logs ${c.logs}</span>` +
    `<span class="cs-count sent">Sent ${c.netSent}</span>` +
    `<span class="cs-count recv">Received ${c.netReceived}</span>` +
    `<span class="cs-count pin">Locked ${c.pinned}</span>`;
  const total = Math.max(1, c.total);
  const seg = (n, color) => `<span style="width:${(n / total * 100).toFixed(1)}%;background:${color}"></span>`;
  meterEl.innerHTML = seg(c.errors, 'var(--error)') + seg(c.warnings, 'var(--meter-warn)') + seg(c.netSent, 'var(--accent)') + seg(c.netReceived, 'var(--ok)') + seg(c.logs, 'var(--text-muted)');
}

function renderTabs(c) {
  const n = (id) => id === 'errors' ? c.errors : id === 'warnings' ? c.warnings : id === 'logs' ? c.logs : id === 'sent' ? c.netSent : id === 'received' ? c.netReceived : c.total;
  tabsEl.innerHTML = TABS.map((t) =>
    `<button class="cs-tab" role="tab" data-filter="${t.id}" aria-selected="${state.filter === t.id}">${escapeHtml(t.label)} · ${n(t.id)}</button>`).join('');
  tabsEl.querySelectorAll('.cs-tab').forEach((b) => b.addEventListener('click', () => { state.filter = b.dataset.filter; refresh(); }));
}

/* rows */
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
  const rows = [];
  if (e.url) rows.push(['URL', String(e.url).slice(0, 1000)]);
  if (e.message) rows.push(['Message', String(e.message).slice(0, 2000)]);
  if (e.status !== undefined) rows.push(['Status', `${e.status}${e.statusText ? ` ${e.statusText}` : ''}`]);
  if (e.durationMs !== undefined) rows.push(['Duration', `${e.durationMs} ms`]);
  if (e.filename) rows.push(['Location', `${e.filename}:${e.lineno ?? ''}:${e.colno ?? ''}`]);
  rows.push(['Time', e.isoTime || new Date(e.timestamp).toISOString()]);
  return rows.map(([k, v]) => `<div class="cs-kv"><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(String(v))}</dd></div>`).join('') +
    (e.stack ? `<h4>Stack trace</h4><pre class="cs-pre">${escapeHtml(String(e.stack).slice(0, 5000))}</pre>` : '') +
    (e.requestBodyPreview ? `<h4>Sent</h4><pre class="cs-pre">${escapeHtml(String(prettyBody(e.requestBodyPreview)).slice(0, 10000))}</pre>` : '') +
    (e.responseBodyPreview ? `<h4>Received</h4><pre class="cs-pre">${escapeHtml(String(prettyBody(e.responseBodyPreview)).slice(0, 10000))}</pre>` : '') +
    (canCurl(e) ? `<div class="cs-copy-row"><button class="cs-btn small" data-copy="cURL" title="Reproduce this request in a terminal">Copy as cURL</button></div>` : '') +
    `<h4>Full JSON</h4><pre class="cs-pre">${escapeHtml(JSON.stringify(e, null, 2).slice(0, 8000))}</pre>`;
}

function makeRow(e, count = 1) {
  const pinned = pinnedIds().has(e.id);
  const row = document.createElement('div');
  row.className = `cs-row cat-${String(e.category || 'log').replace(/[^a-z-]/g, '') || 'log'}${pinned ? ' pinned' : ''}`;
  const meta = metaOf(e);
  row.innerHTML =
    `<button class="cs-row-head" type="button">` +
    `<span class="cs-row-top">` +
    `<span class="cs-badge">${escapeHtml(String(badgeLabel(e)).slice(0, 12))}</span>` +
    `<span class="cs-preview">${escapeHtml(String(e.preview || '').slice(0, 300))}</span>` +
    (count > 1 ? `<span class="cs-count-badge">×${count}</span>` : '') +
    `<span class="cs-time">${escapeHtml(formatTime(e.timestamp))}</span>` +
    `<span class="cs-row-actions">` +
    `<span class="cs-icon-btn${pinned ? ' active' : ''}" data-act="pin" title="Lock / unlock">${pinned ? '★' : '☆'}</span>` +
    `<span class="cs-icon-btn" data-act="copy" title="Copy preview">⧉</span>` +
    `<span class="cs-icon-btn" data-act="copy-json" title="Copy full JSON">{ }</span>` +
    (canCurl(e) ? `<span class="cs-icon-btn" data-act="curl" title="Copy as cURL">cURL</span>` : '') +
    `<span class="cs-icon-btn" data-act="ignore" title="Ignore similar entries on this site">🚫</span>` +
    `</span>` +
    `<span class="cs-chevron">▶</span>` +
    `</span>` +
    (meta.length ? `<span class="cs-row-meta">${meta.map((m) => escapeHtml(m)).join('<span class="cs-meta-sep">·</span>')}</span>` : '') +
    `</button>` +
    `<div class="cs-detail">${detailHtml(e)}</div>`;
  row.querySelector('.cs-row-head').addEventListener('click', (ev) => {
    if (ev.target.closest('[data-act]')) return;
    row.classList.toggle('open');
  });
  row.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (btn.dataset.copy === 'cURL') void copyText(toCurl(e));
    });
  });
  row.querySelector('[data-act="pin"]').addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (pinned) state.pinned = state.pinned.filter((x) => x.id !== e.id);
    else state.pinned.unshift({ ...e, pinnedAt: Date.now() });
    void persistPins();
    refresh();
  });
  row.querySelector('[data-act="copy"]').addEventListener('click', (ev) => {
    ev.stopPropagation();
    void copyText(`${badgeLabel(e)} ${formatTime(e.timestamp)} ${e.preview || ''}`);
  });
  row.querySelector('[data-act="copy-json"]').addEventListener('click', (ev) => {
    ev.stopPropagation();
    void copyText(JSON.stringify(e, null, 2));
  });
  const curlBtn = row.querySelector('[data-act="curl"]');
  if (curlBtn) curlBtn.addEventListener('click', (ev) => { ev.stopPropagation(); void copyText(toCurl(e)); });
  row.querySelector('[data-act="ignore"]').addEventListener('click', (ev) => {
    ev.stopPropagation();
    void ignoreFromEntry(e);
  });
  return row;
}

function visible(list) {
  let out = list.filter((e) => matchesFilter(e, state.filter) && matchQuery(e) && !isIgnored(e));
  if (state.lockedOnly) {
    const ids = pinnedIds();
    out = out.filter((e) => ids.has(e.id));
  }
  return out;
}

function renderPinned() {
  const list = visible(state.pinned);
  $('pinnedLabel').textContent = `Locked (${list.length}/${state.pinned.length})`;
  pinnedListEl.innerHTML = '';
  if (list.length === 0) {
    pinnedListEl.innerHTML = `<div class="cs-empty">No locked entries. Tap ☆ to lock one.</div>`;
    return;
  }
  const frag = document.createDocumentFragment();
  for (const e of sorted(list).slice(0, 50)) frag.appendChild(makeRow(e));
  pinnedListEl.appendChild(frag);
}

/* waterfall (network timeline) */
function waterfallRows(source) {
  const list = source.filter((e) => isNetwork(e) && matchQuery(e) && !isIgnored(e));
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
    listEl.innerHTML = `<div class="cs-empty">Waterfall: no network requests match.<br />Send fetch/XHR from the page.</div>`;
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
      `<span class="cs-preview">${escapeHtml(String(e.url || '').slice(0, 300))}</span>` +
      `<span class="cs-wf-track"><span class="cs-wf-bar ${cls}" style="left:${left.toFixed(2)}%;width:${width.toFixed(2)}%"></span></span>` +
      `<span class="cs-wf-dur">${r.dur != null ? `${r.dur} ms` : 'pending'}</span>` +
      `<span class="cs-row-actions">` +
      `<span class="cs-icon-btn${pinnedIds().has(e.id) ? ' active' : ''}" data-act="pin" title="Lock / unlock">${pinnedIds().has(e.id) ? '★' : '☆'}</span>` +
      `<span class="cs-icon-btn" data-act="copy-json" title="Copy full JSON">{ }</span>` +
      (canCurl(e) ? `<span class="cs-icon-btn" data-act="curl" title="Copy as cURL">cURL</span>` : '') +
      `</span>` +
      `<span class="cs-chevron">▶</span>` +
      `</span>` +
      `</button>` +
      `<div class="cs-detail">${detailHtml(e)}</div>`;
    row.querySelector('.cs-row-head').addEventListener('click', (ev) => {
      if (ev.target.closest('[data-act]')) return;
      row.classList.toggle('open');
    });
    row.querySelectorAll('[data-act]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const act = btn.dataset.act;
        if (act === 'pin') {
          if (pinnedIds().has(e.id)) state.pinned = state.pinned.filter((x) => x.id !== e.id);
          else state.pinned.unshift({ ...e, pinnedAt: Date.now() });
          void persistPins();
          refresh();
        } else if (act === 'copy-json') void copyText(JSON.stringify(e, null, 2));
        else if (act === 'curl') void copyText(toCurl(e));
      });
    });
    row.querySelectorAll('[data-copy]').forEach((btn) => {
      btn.addEventListener('click', () => { if (btn.dataset.copy === 'cURL') void copyText(toCurl(e)); });
    });
    frag.appendChild(row);
  }
  listEl.appendChild(frag);
}

/* ignore rules (quick add from a row) */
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
  try { await chrome.storage.sync.set({ [IGNORE_KEY]: state.ignore }); } catch { /* quota */ }
  recompileIgnores();
  refresh();
}

/* multi-tab dashboard */
async function renderDashboard() {
  const box = $('dashList');
  if (!box) return;
  let tabs = [];
  try {
    const res = await chrome.runtime.sendMessage({ type: 'CONSOLE_SCOPE_DASHBOARD' });
    if (res && res.ok) tabs = Array.isArray(res.tabs) ? res.tabs : [];
  } catch { /* ignore */ }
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
    btn.addEventListener('click', () => void switchToTab(t));
    row.appendChild(btn);
    box.appendChild(row);
  }
}

async function switchToTab(t) {
  state.tabId = t.tabId;
  state.tabUrl = t.url || '';
  state.host = hostOf(state.tabUrl);
  state.entries = [];
  state.pending = [];
  state.enabled = false;
  $('tabUrl').textContent = state.tabUrl || `tab #${t.tabId}`;
  $('tabUrl').title = state.tabUrl || '';
  recompileIgnores();
  await fetchState();
  await loadLogs();
  refresh();
}

function renderStream() {
  if (!state.enabled) {
    listEl.innerHTML = `<div class="cs-empty">Monitoring is off — nothing is being captured.<br />Turn the switch on above, then reload the page to capture from page start.</div>`;
    return;
  }
  if (state.waterfall) { renderWaterfall(state.entries); return; }
  const ordered = sorted(visible(state.entries)).slice(-300);
  listEl.innerHTML = '';
  if (ordered.length === 0) {
    const filtered = state.query || state.filter !== 'all';
    listEl.innerHTML = `<div class="cs-empty">${filtered ? `No matches${state.query ? ` for “${escapeHtml(state.query)}”` : ''} — clear the search or switch filters.` : 'No entries yet. Interact with the page.'}</div>`;
    return;
  }

  const buckets = {};
  for (const g of GROUPS) buckets[g.id] = [];
  for (const e of ordered) buckets[groupOf(e)].push(e);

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
    for (const grp of grouped(items)) {
      const rep = state.sort === 'oldest' ? grp.items[0] : grp.items[grp.items.length - 1];
      frag.appendChild(makeRow(rep, grp.items.length));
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

function refresh() {
  const c = counts();
  renderCounts(c);
  renderTabs(c);
  renderPinned();
  renderStream();
  $('pausedInfo').textContent = state.paused && state.enabled ? `Paused · ${state.pending.length} held` : '';
  const btn = $('pauseBtn');
  btn.textContent = state.paused ? `Resume (${state.pending.length})` : 'Pause';
  btn.setAttribute('aria-pressed', String(state.paused));
  renderEnable();
}

/* export */
function exportText(entries, fmt) {
  if (fmt === 'html') return { text: window.CRReport.buildDocument(reportData(entries)), mime: 'text/html', ext: 'html' };
  if (fmt === 'json') return { text: JSON.stringify(entries, null, 2), mime: 'application/json', ext: 'json' };
  if (fmt === 'csv') {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = entries.map((e) => [e.timestamp, e.isoTime, e.category, e.kind, e.level || '', e.method || '', e.status ?? '', e.url || e.pageUrl || '', (e.preview || '').replace(/\r?\n/g, ' ')].map(esc).join(','));
    return { text: ['timestamp,isoTime,category,kind,level,method,status,url,preview', ...lines].join('\n'), mime: 'text/csv', ext: 'csv' };
  }
  if (fmt === 'txt') {
    const titles = { errors: 'ERRORS', warnings: 'WARNINGS', logs: 'LOGS & INFO', network: 'NETWORK' };
    const parts = [
      'Console Radar report',
      `${entries.length} entries · ${new Date().toISOString()}${state.host ? ` · ${state.host}` : ''}`,
      ''
    ];
    for (const g of ['errors', 'warnings', 'logs', 'network']) {
      const items = entries.filter((e) => groupOf(e) === g);
      if (items.length === 0) continue;
      parts.push(`---- ${titles[g]} (${items.length})`, '');
      for (const e of items) {
        parts.push(`[${e.isoTime || new Date(e.timestamp).toISOString()}] [${badgeLabel(e)}] ${e.preview || ''}`);
        if (e.url) parts.push(`         url: ${e.url}`);
        if (e.stack) parts.push(String(e.stack).split('\n').map((l) => `         ${l}`).join('\n'));
        parts.push('');
      }
    }
    return { text: parts.join('\n'), mime: 'text/plain', ext: 'txt' };
  }
  if (fmt === 'md') {
    const titles = { errors: 'Errors', warnings: 'Warnings', logs: 'Logs & info', network: 'Network' };
    const counts = { errors: 0, warnings: 0, logs: 0, network: 0 };
    for (const e of entries) counts[groupOf(e)] = (counts[groupOf(e)] || 0) + 1;
    const out = [
      '# Console Radar report', '',
      `**Exported:** ${new Date().toISOString()} · **Entries:** ${entries.length} · **Filter:** \`${state.filter}\``,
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
    return { text: out.join('\n'), mime: 'text/markdown', ext: 'md' };
  }
  return { text: JSON.stringify(entries, null, 2), mime: 'application/json', ext: 'json' };
}

const FILTER_GROUPS = { errors: ['errors'], warnings: ['warnings'], logs: ['logs'], sent: ['network'], received: ['network'] };

function selectedExportEntries() {
  const cats = new Set([...document.querySelectorAll('#exportMenu .exp-cat:checked')].map((c) => c.value));
  return sorted(visible([...state.pinned, ...state.entries])).filter((e) => cats.has(groupOf(e)));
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
    url: state.tabUrl || '',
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
    download(`console-radar-tab-${state.tabId ?? 'unknown'}.html`, window.CRReport.buildDocument(reportData(entries)), 'text/html');
  }
}

function download(filename, text, mime) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* events */
chrome.runtime.onMessage.addListener((msg) => {
  try {
    if (msg && msg.type === 'CONSOLE_SCOPE_NEW' && msg.tabId === state.tabId && msg.entry) {
      if (!state.enabled) return;
      if (state.paused) { state.pending.push(msg.entry); refresh(); return; }
      state.entries.push(msg.entry);
      if (state.entries.length > 2000) state.entries.splice(0, state.entries.length - 2000);
      refresh();
    }
    if (msg && msg.type === 'CONSOLE_SCOPE_NEW' && state.dashOpen) void renderDashboard();
  } catch { /* ignore */ }
});

chrome.storage.onChanged.addListener((changes, area) => {
  try {
    if (area === 'sync' && changes[IGNORE_KEY]) void loadIgnoreRules().then(() => refresh());
  } catch { /* ignore */ }
});

searchEl.addEventListener('input', () => { state.query = searchEl.value.trim(); renderStream(); renderPinned(); });
$('sortSelect').addEventListener('change', (e) => { state.sort = e.target.value; refresh(); });
$('lockedOnly').addEventListener('change', (e) => { state.lockedOnly = e.target.checked; refresh(); });
$('groupSimilar').addEventListener('change', (e) => { state.groupSimilar = e.target.checked; renderStream(); });
$('autoScroll').addEventListener('change', (e) => { state.autoScroll = e.target.checked; });
$('themeSelect').addEventListener('change', async (e) => {
  applyTheme(e.target.value);
  try { await chrome.storage.sync.set({ [THEME_KEY]: normalizeTheme(e.target.value) }); } catch { /* ignore */ }
});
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
  if (state.tabId != null) chrome.tabs.reload(state.tabId).catch(() => {});
});
$('popBtn').addEventListener('click', () => {
  if (state.tabId == null) return;
  void chrome.tabs.create({ url: chrome.runtime.getURL(`panel.html?tab=${state.tabId}`) });
});
$('pauseBtn').addEventListener('click', () => {
  state.paused = !state.paused;
  if (!state.paused && state.pending.length) {
    state.entries.push(...state.pending);
    state.pending = [];
  }
  refresh();
});
$('wfBtn').addEventListener('click', () => {
  state.waterfall = !state.waterfall;
  $('wfBtn').setAttribute('aria-pressed', String(state.waterfall));
  renderStream();
});
$('dashBtn').addEventListener('click', () => {
  state.dashOpen = !state.dashOpen;
  $('dashDrawer').classList.toggle('show', state.dashOpen);
  $('dashBtn').setAttribute('aria-pressed', String(state.dashOpen));
  if (state.dashOpen) {
    void renderDashboard();
    if (!state.dashTimer) state.dashTimer = setInterval(() => { if (state.dashOpen) void renderDashboard(); }, 3000);
  } else if (state.dashTimer) {
    clearInterval(state.dashTimer);
    state.dashTimer = null;
  }
});
$('clearBtn').addEventListener('click', async () => {
  if (state.tabId != null) await chrome.runtime.sendMessage({ type: 'CONSOLE_SCOPE_CLEAR', tabId: state.tabId }).catch(() => {});
  state.entries = [];
  state.pending = [];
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

function doExport(fmt) {
  const entries = selectedExportEntries();
  const base = `console-radar-tab-${state.tabId ?? 'unknown'}-${state.filter}`;
  if (fmt === 'pdf') { void openReport(entries); return; }
  const { text, mime, ext } = exportText(entries, fmt);
  download(`${base}.${ext}`, text, mime);
}

async function loadLogs() {
  if (state.tabId == null) return;
  try {
    const res = await chrome.runtime.sendMessage({ type: 'CONSOLE_SCOPE_GET', tabId: state.tabId, limit: 500 });
    if (res && res.ok) {
      state.enabled = res.enabled === true;
      state.entries = Array.isArray(res.entries) ? res.entries : [];
    }
  } catch { /* ignore */ }
}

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

/* boot */
(async () => {
  try {
    const t = await chrome.storage.sync.get({ [THEME_KEY]: 'system' });
    applyTheme(t[THEME_KEY]);
  } catch { applyTheme('system'); }
  try {
    const local = await chrome.storage.local.get({ [PIN_KEY]: [] });
    state.pinned = Array.isArray(local[PIN_KEY]) ? local[PIN_KEY] : [];
  } catch { /* ignore */ }
  await loadIgnoreRules();
  try {
    let tab = null;
    for (let i = 0; i < 6 && !tab; i++) {
      const [t] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => [null]);
      if (t && typeof t.url === 'string' && t.url.startsWith('chrome-extension://')) {
        const m = t.url.match(/[?&]tab=(\d+)/);
        tab = m ? await chrome.tabs.get(Number(m[1])).catch(() => null) : t;
      } else if (t && typeof t.id === 'number') {
        tab = t;
      }
      if (!tab) await new Promise((r) => setTimeout(r, 300));
    }
    if (tab && typeof tab.id === 'number') {
      state.tabId = tab.id;
      state.tabUrl = tab.url || '';
      state.host = hostOf(state.tabUrl);
      state.incognito = tab.incognito === true;
      if (state.incognito && !(await isAllowedIncognito())) blockIncognitoUi();
      $('tabUrl').textContent = state.tabUrl;
      $('tabUrl').title = state.tabUrl;
      await fetchState();
      await loadLogs();
    } else {
      $('tabUrl').textContent = 'No active tab';
    }
  } catch { $('tabUrl').textContent = 'Unable to load logs'; }
  refresh();
})();
