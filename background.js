/**
 * console-radar / background.js
 * MV3 service worker: stores log entries per tab, trims to a configurable
 * max buffer size, updates the action badge (errors + warnings), captures
 * failed requests via webRequest, and serves popup / DevTools panel clients.
 *
 * Capture is DEFAULT-OFF: nothing is collected for a tab until the user
 * explicitly enables monitoring for it (popup/panel switch), or the site's
 * hostname is on the trusted list ("Always on for this site").
 *
 * State is kept in memory for speed and mirrored to chrome.storage.session
 * so entries survive service-worker suspension.
 */

const DEFAULT_MAX_BUFFER = 1000;
const MAX_BUFFER_HARD_CAP = 10000;
const TRUSTED_KEY = 'cs_trusted_hosts';

// tabId -> Array<entry>
const buffers = new Map();
// tabId -> url (last known)
const tabUrls = new Map();
// Tabs with capture explicitly enabled (session-scoped, default OFF).
const enabledTabs = new Set();
// Hostnames auto-enabled via "Always on for this site" (synced).
let trustedHosts = new Set();
let maxBuffer = DEFAULT_MAX_BUFFER;
let ready = false;

/* ------------------------- storage helpers ------------------------- */

function hostOf(url) {
  try {
    const u = new URL(String(url || ''));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.hostname.toLowerCase();
  } catch {
    return '';
  }
}

async function loadSettings() {
  try {
    const stored = await chrome.storage.sync.get({ maxBufferSize: DEFAULT_MAX_BUFFER, [TRUSTED_KEY]: [] });
    const n = Number(stored.maxBufferSize);
    maxBuffer = Number.isFinite(n)
      ? Math.min(Math.max(Math.floor(n), 50), MAX_BUFFER_HARD_CAP)
      : DEFAULT_MAX_BUFFER;
    const list = Array.isArray(stored[TRUSTED_KEY]) ? stored[TRUSTED_KEY] : [];
    trustedHosts = new Set(list.map((h) => String(h).toLowerCase()).filter(Boolean));
  } catch {
    maxBuffer = DEFAULT_MAX_BUFFER;
  }
}

async function restoreSession() {
  try {
    const session = await chrome.storage.session.get({ buffers: {}, tabUrls: {}, enabledTabs: [] });
    for (const [tabId, entries] of Object.entries(session.buffers || {})) {
      if (Array.isArray(entries)) buffers.set(Number(tabId), entries.slice(-maxBuffer));
    }
    for (const [tabId, url] of Object.entries(session.tabUrls || {})) {
      tabUrls.set(Number(tabId), String(url));
    }
    for (const tabId of session.enabledTabs || []) {
      if (Number.isFinite(Number(tabId))) enabledTabs.add(Number(tabId));
    }
  } catch {
    // Session restore is best-effort.
  }
}

let persistTimer = null;
function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(async () => {
    persistTimer = null;
    try {
      const obj = {};
      for (const [tabId, entries] of buffers) obj[String(tabId)] = entries.slice(-maxBuffer);
      const urls = {};
      for (const [tabId, url] of tabUrls) urls[String(tabId)] = url;
      await chrome.storage.session.set({ buffers: obj, tabUrls: urls, enabledTabs: [...enabledTabs] });
    } catch {
      // Quota or shutdown: ignore, memory copy remains authoritative.
    }
  }, 800);
}

async function init() {
  if (ready) return;
  await loadSettings();
  await restoreSession();
  ready = true;
}

// Storage changes (options page, trusted sites, buffer cap).
chrome.storage.onChanged.addListener((changes, area) => {
  try {
    if (area === 'sync' && changes.maxBufferSize) {
      const n = Number(changes.maxBufferSize.newValue);
      if (Number.isFinite(n)) {
        maxBuffer = Math.min(Math.max(Math.floor(n), 50), MAX_BUFFER_HARD_CAP);
        for (const [tabId, entries] of buffers) {
          if (entries.length > maxBuffer) buffers.set(tabId, entries.slice(-maxBuffer));
        }
        schedulePersist();
      }
    }
    if (area === 'sync' && changes[TRUSTED_KEY]) {
      const list = Array.isArray(changes[TRUSTED_KEY].newValue) ? changes[TRUSTED_KEY].newValue : [];
      trustedHosts = new Set(list.map((h) => String(h).toLowerCase()).filter(Boolean));
    }
  } catch { /* ignore */ }
});

/* ------------------------- enablement (default OFF) ------------------------- */

function isEnabled(tabId) {
  return typeof tabId === 'number' && enabledTabs.has(tabId);
}

async function setEnabled(tabId, on, host = '') {
  if (typeof tabId !== 'number' || tabId < 0) return false;
  await init();
  if (on) {
    enabledTabs.add(tabId);
    if (host) tabUrls.set(tabId, tabUrls.get(tabId) || '');
  } else {
    enabledTabs.delete(tabId);
  }
  schedulePersist();
  // Tell every frame in the tab so dormant content scripts can start/stop.
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'CONSOLE_SCOPE_ENABLE_CHANGED', enabled: on }).catch(() => {});
  } catch { /* tab may have no content script context (e.g. chrome://) */ }
  await updateAction(tabId);
  return on;
}

async function updateAction(tabId) {
  try {
    const on = isEnabled(tabId);
    const title = on ? 'Console Radar — monitoring ON' : 'Console Radar — OFF (open and enable to start)';
    await chrome.action.setTitle({ title, tabId }).catch(() => {});
    if (!on) {
      await chrome.action.setBadgeText({ text: '', tabId }).catch(() => {});
      return;
    }
    await updateBadge(tabId);
  } catch { /* ignore */ }
}

/* ------------------------- core store ------------------------- */

function normalizeEntry(raw) {
  const now = Date.now();
  const entry = raw && typeof raw === 'object' ? raw : { preview: String(raw) };
  return {
    id: typeof entry.id === 'string' ? entry.id : `bg-${now}-${Math.random().toString(36).slice(2, 8)}`,
    kind: typeof entry.kind === 'string' ? entry.kind : 'console',
    category: typeof entry.category === 'string' ? entry.category : 'log',
    level: typeof entry.level === 'string' ? entry.level : undefined,
    direction: typeof entry.direction === 'string' ? entry.direction : undefined,
    transport: typeof entry.transport === 'string' ? entry.transport : undefined,
    timestamp: Number.isFinite(entry.timestamp) ? entry.timestamp : now,
    isoTime: typeof entry.isoTime === 'string' ? entry.isoTime : new Date(now).toISOString(),
    preview: typeof entry.preview === 'string' ? entry.preview.slice(0, 1000) : '(entry)',
    ...entry,
    timestamp: Number.isFinite(entry.timestamp) ? entry.timestamp : now
  };
}

function countsFor(tabId) {
  const entries = buffers.get(tabId) || [];
  let errors = 0;
  let warnings = 0;
  let logs = 0;
  let netSent = 0;
  let netReceived = 0;
  for (const e of entries) {
    if (e.category === 'error') errors += 1;
    else if (e.category === 'warning') warnings += 1;
    else if (e.category === 'network-sent') netSent += 1;
    else if (e.category === 'network-received') netReceived += 1;
    else logs += 1;
  }
  return { total: entries.length, errors, warnings, logs, netSent, netReceived };
}

async function updateBadge(tabId) {
  try {
    if (!isEnabled(tabId)) return;
    const { errors, warnings } = countsFor(tabId);
    const n = errors + warnings;
    // Only badge the currently active tab to avoid stale counts.
    const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => [null]);
    const targetTab = active && typeof active.id === 'number' ? active.id : tabId;
    if (tabId !== targetTab) return;
    await chrome.action.setBadgeText({ text: n > 0 ? (n > 99 ? '99+' : String(n)) : 'ON', tabId: targetTab }).catch(() => {});
    await chrome.action.setBadgeBackgroundColor({
      color: n > 0 ? (errors > 0 ? '#B42318' : '#B54708') : '#175CD3',
      tabId: targetTab
    }).catch(() => {});
  } catch {
    // Badge failures must never break logging.
  }
}

async function pushEntry(tabId, rawEntry) {
  if (typeof tabId !== 'number' || tabId < 0) return;
  await init();
  // Default-OFF gate: drop anything from tabs the user did not enable.
  if (!isEnabled(tabId)) return;
  const entry = normalizeEntry(rawEntry);
  let list = buffers.get(tabId);
  if (!list) {
    list = [];
    buffers.set(tabId, list);
  }
  list.push(entry);
  if (list.length > maxBuffer) list.splice(0, list.length - maxBuffer);
  schedulePersist();
  void updateBadge(tabId);
  // Broadcast to open popup / panel clients.
  try {
    await chrome.runtime.sendMessage({ type: 'CONSOLE_SCOPE_NEW', tabId, entry }).catch(() => {});
  } catch { /* no listeners */ }
}

async function clearTab(tabId) {
  buffers.set(tabId, []);
  try {
    // Keep the ON marker when monitoring is active; clear counts otherwise.
    if (isEnabled(tabId)) {
      await chrome.action.setBadgeText({ text: 'ON', tabId }).catch(() => {});
    } else {
      await chrome.action.setBadgeText({ text: '', tabId }).catch(() => {});
    }
  } catch { /* ignore */ }
  schedulePersist();
}

/* ------------------------- message protocol ------------------------- */

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    await init();
    if (!message || typeof message.type !== 'string') {
      sendResponse({ ok: false, error: 'unknown message' });
      return;
    }
    switch (message.type) {
      case 'CONSOLE_SCOPE_EVENT': {
        const tabId = sender.tab && typeof sender.tab.id === 'number'
          ? sender.tab.id
          : (typeof message.tabId === 'number' ? message.tabId : null);
        const frameUrl = sender.tab ? sender.tab.url : undefined;
        if (typeof tabId === 'number') {
          if (frameUrl) tabUrls.set(tabId, String(frameUrl).slice(0, 2000));
          await pushEntry(tabId, {
            ...message.entry,
            frameId: sender.frameId,
            tabUrl: frameUrl ? String(frameUrl).slice(0, 2000) : undefined
          });
        }
        sendResponse({ ok: true });
        break;
      }
      case 'CONSOLE_SCOPE_INIT': {
        // New document in a frame. Top-frame navigations reset the buffer and
        // re-evaluate enablement: trusted hosts auto-enable, everything else
        // stays OFF until the user opts in.
        const tabId = sender.tab && typeof sender.tab.id === 'number' ? sender.tab.id : null;
        if (typeof tabId === 'number' && message.isTopFrame) {
          buffers.set(tabId, []);
          const url = typeof message.url === 'string' ? message.url.slice(0, 2000) : '';
          if (url) tabUrls.set(tabId, url);
          const host = hostOf(url || sender.tab.url);
          // Trusted hosts auto-enable. Tabs the user enabled stay enabled
          // across reloads — never silently turn OFF here.
          if (host && trustedHosts.has(host)) {
            enabledTabs.add(tabId);
          }
          schedulePersist();
          await updateAction(tabId);
          sendResponse({ ok: true, enabled: isEnabled(tabId) });
        } else if (typeof tabId === 'number') {
          sendResponse({ ok: true, enabled: isEnabled(tabId) });
        } else {
          sendResponse({ ok: true, enabled: false });
        }
        break;
      }
      case 'CONSOLE_SCOPE_STATE': {
        const tabId = Number(message.tabId);
        const url = typeof message.url === 'string' ? message.url : (tabUrls.get(tabId) || '');
        const host = hostOf(url);
        sendResponse({
          ok: true,
          enabled: isEnabled(tabId),
          trusted: host ? trustedHosts.has(host) : false,
          host,
          maxBuffer
        });
        break;
      }
      case 'CONSOLE_SCOPE_SET': {
        const tabId = Number(message.tabId);
        const host = typeof message.host === 'string' ? message.host.toLowerCase() : '';
        if (message.trustSite && host) {
          trustedHosts.add(host);
          try {
            await chrome.storage.sync.set({ [TRUSTED_KEY]: [...trustedHosts] });
          } catch { /* ignore */ }
        }
        const enabled = await setEnabled(tabId, message.enabled === true);
        sendResponse({ ok: true, enabled, trusted: host ? trustedHosts.has(host) : false });
        break;
      }
      case 'CONSOLE_SCOPE_UNTRUST': {
        const host = String(message.host || '').toLowerCase();
        trustedHosts.delete(host);
        try {
          await chrome.storage.sync.set({ [TRUSTED_KEY]: [...trustedHosts] });
        } catch { /* ignore */ }
        sendResponse({ ok: true, trustedHosts: [...trustedHosts] });
        break;
      }
      case 'CONSOLE_SCOPE_TRUSTED': {
        sendResponse({ ok: true, trustedHosts: [...trustedHosts] });
        break;
      }
      case 'CONSOLE_SCOPE_GET': {
        const tabId = Number(message.tabId);
        const entries = buffers.get(tabId) || [];
        const limit = Math.min(Math.max(Number(message.limit) || 500, 1), maxBuffer);
        sendResponse({
          ok: true,
          entries: isEnabled(tabId) ? entries.slice(-limit) : [],
          counts: countsFor(tabId),
          maxBuffer,
          enabled: isEnabled(tabId)
        });
        break;
      }
      case 'CONSOLE_SCOPE_CLEAR': {
        const tabId = Number(message.tabId);
        if (Number.isFinite(tabId)) await clearTab(tabId);
        sendResponse({ ok: true });
        break;
      }
      case 'CONSOLE_SCOPE_DASHBOARD': {
        const ids = new Set([...buffers.keys(), ...enabledTabs]);
        let activeId = null;
        try {
          const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          activeId = active && typeof active.id === 'number' ? active.id : null;
        } catch { /* ignore */ }
        const tabs = [];
        for (const tabId of ids) {
          if (!Number.isFinite(tabId) || tabId < 0) continue;
          const counts = countsFor(tabId);
          if (!isEnabled(tabId) && counts.total === 0) continue;
          let info = null;
          try { info = await chrome.tabs.get(tabId); } catch { continue; }
          tabs.push({
            tabId,
            url: info.url || tabUrls.get(tabId) || '',
            title: info.title || '',
            active: info.id === activeId,
            enabled: isEnabled(tabId),
            counts
          });
        }
        tabs.sort((a, b) => (b.active - a.active) || (b.counts.errors - a.counts.errors) || (b.counts.warnings - a.counts.warnings) || (b.counts.total - a.counts.total));
        sendResponse({ ok: true, tabs });
        break;
      }
      case 'CONSOLE_SCOPE_SETTINGS': {
        sendResponse({ ok: true, maxBuffer, trustedHosts: [...trustedHosts] });
        break;
      }
      default:
        sendResponse({ ok: false, error: `unknown type ${message.type}` });
    }
  })();
  return true; // async response
});

/* ------------------------- tab lifecycle ------------------------- */

// Full navigations: reset buffer; enablement follows the trusted list (OFF otherwise).
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  try {
    if (changeInfo.status === 'loading' && typeof changeInfo.url === 'string') {
      buffers.set(tabId, []);
      tabUrls.set(tabId, changeInfo.url.slice(0, 2000));
      // Enablement is session-scoped per tab and survives reloads/navigations
      // (the gate asks users to reload after enabling). Trusted hosts are
      // auto-enabled on the first document via CONSOLE_SCOPE_INIT.
      schedulePersist();
      void updateAction(tabId);
    }
  } catch { /* ignore */ }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  buffers.delete(tabId);
  tabUrls.delete(tabId);
  enabledTabs.delete(tabId);
  schedulePersist();
});

chrome.tabs.onActivated.addListener(async (info) => {
  try {
    await init();
    await updateAction(info.tabId);
  } catch { /* ignore */ }
});

// Clicking the icon with no popup state still refreshes the indicator.
chrome.action.onClicked.addListener((tab) => {
  if (tab && typeof tab.id === 'number') void updateAction(tab.id);
});

/* ------------------------- failed requests (webRequest) ------------------------- */

function webRequestEntry(details, failed) {
  return {
    id: `wr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    kind: failed ? 'network-error' : 'network-received',
    category: failed ? 'error' : 'network-received',
    direction: 'received',
    transport: `webrequest:${details.type || 'other'}`,
    timestamp: Date.now(),
    isoTime: new Date().toISOString(),
    method: String(details.method || 'GET').toUpperCase(),
    url: String(details.url || '').slice(0, 2000),
    status: Number(details.statusCode) || 0,
    statusText: failed ? String(details.error || 'request failed').slice(0, 300) : '',
    message: failed ? `Request failed: ${String(details.error || 'unknown error').slice(0, 500)}` : undefined,
    pageUrl: details.tabId >= 0 ? tabUrls.get(details.tabId) : undefined,
    preview: failed
      ? `FAILED ${String(details.method || 'GET').toUpperCase()} ${String(details.url || '').slice(0, 300)} — ${String(details.error || 'blocked').slice(0, 150)}`
      : `${Number(details.statusCode) || '?'} ${String(details.url || '').slice(0, 300)}`
  };
}

try {
  chrome.webRequest.onErrorOccurred.addListener(
    (details) => {
      try {
        // Ignore background/extension noise and non-tab requests.
        if (typeof details.tabId !== 'number' || details.tabId < 0) return;
        if (!isEnabled(details.tabId)) return;
        if (String(details.url || '').startsWith('chrome-extension://')) return;
        // Fetch/XHR/WebSocket failures are already reported with bodies from
        // the page hook; only add webRequest entries for other resource types
        // to avoid duplicates.
        if (details.type === 'xmlhttprequest' || details.type === 'websocket') return;
        void pushEntry(details.tabId, webRequestEntry(details, true));
      } catch { /* ignore */ }
    },
    { urls: ['<all_urls>'] }
  );

  chrome.webRequest.onCompleted.addListener(
    (details) => {
      try {
        if (typeof details.tabId !== 'number' || details.tabId < 0) return;
        if (!isEnabled(details.tabId)) return;
        if (String(details.url || '').startsWith('chrome-extension://')) return;
        const status = Number(details.statusCode) || 0;
        // Only surface HTTP error statuses (>=400) to keep noise down.
        if (status < 400) return;
        if (details.type === 'xmlhttprequest' || details.type === 'websocket') return;
        void pushEntry(details.tabId, webRequestEntry(details, false));
      } catch { /* ignore */ }
    },
    { urls: ['<all_urls>'] }
  );
} catch {
  // webRequest unavailable (e.g. restricted profile): page hooks still work.
}

void init();
