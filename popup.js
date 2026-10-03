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
  incognitoBlocked: false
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
function detailHtml(e) {
  const rows = [];
  if (e.url) rows.push(['URL', String(e.url).slice(0, 1000)]);
  if (e.message) rows.push(['Message', String(e.message).slice(0, 2000)]);
  if (e.status !== undefined) rows.push(['Status', `${e.status}${e.statusText ? ` ${e.statusText}` : ''}`]);
  if (e.filename) rows.push(['Location', `${e.filename}:${e.lineno ?? ''}:${e.colno ?? ''}`]);
  rows.push(['Time', e.isoTime || new Date(e.timestamp).toISOString()]);
  return rows.map(([k, v]) => `<div class="cs-kv"><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(String(v))}</dd></div>`).join('') +
    (e.stack ? `<h4>Stack trace</h4><pre class="cs-pre">${escapeHtml(String(e.stack).slice(0, 5000))}</pre>` : '') +
    (e.requestBodyPreview ? `<h4>Sent</h4><pre class="cs-pre">${escapeHtml(String(e.requestBodyPreview).slice(0, 4000))}</pre>` : '') +
    (e.responseBodyPreview ? `<h4>Received</h4><pre class="cs-pre">${escapeHtml(String(e.responseBodyPreview).slice(0, 4000))}</pre>` : '') +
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
  return row;
}

function visible(list) {
  let out = list.filter((e) => matchesFilter(e, state.filter) && matchQuery(e));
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

function renderStream() {
  if (!state.enabled) {
    listEl.innerHTML = `<div class="cs-empty">Monitoring is off — nothing is being captured.<br />Turn the switch on above, then reload the page to capture from page start.</div>`;
    return;
  }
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
