(function () {
  const NOW = Date.now();
  window.__clip = null;
  try { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.__clip = t; } }, configurable: true }); } catch { /* ignore */ }

  const ENTRIES = [
    { id: 'e1', kind: 'console', category: 'log', level: 'log', timestamp: NOW - 3000, isoTime: new Date(NOW - 3000).toISOString(), preview: 'hello world', args: ['hello world'], pageUrl: 'https://example.com/app', isTopFrame: true },
    { id: 'e2', kind: 'error', category: 'error', level: 'error', timestamp: NOW - 2000, isoTime: new Date(NOW - 2000).toISOString(), preview: 'Boom failed', message: 'Boom failed', stack: 'Error: Boom\n    at x.js:1:1', pageUrl: 'https://example.com/app', isTopFrame: true },
    { id: 'e3', kind: 'console', category: 'warning', level: 'warn', timestamp: NOW - 1000, isoTime: new Date(NOW - 1000).toISOString(), preview: 'NOISY resize observer loop', message: 'NOISY resize observer loop', pageUrl: 'https://example.com/app', isTopFrame: true },
    { id: 'n1s', kind: 'network-sent', category: 'network-sent', direction: 'sent', transport: 'fetch', requestId: 'r1', method: 'POST', url: 'https://api.example.com/submit', requestHeaders: { 'Content-Type': 'application/json', 'X-Token': 'abc' }, requestBodyPreview: '{"a":1}', timestamp: NOW - 500, isoTime: new Date(NOW - 500).toISOString(), preview: 'POST https://api.example.com/submit', pageUrl: 'https://example.com/app', isTopFrame: true },
    { id: 'n1r', kind: 'network-received', category: 'network-received', direction: 'received', transport: 'fetch', requestId: 'r1', method: 'POST', url: 'https://api.example.com/submit', status: 200, statusText: 'OK', durationMs: 42, responseBodyPreview: '{"ok":true}', timestamp: NOW - 458, isoTime: new Date(NOW - 458).toISOString(), preview: '200 https://api.example.com/submit (42ms)', pageUrl: 'https://example.com/app', isTopFrame: true }
  ];

  const DASH_TABS = [
    { tabId: 123, url: 'https://example.com/app', title: 'Example App', active: true, enabled: true, counts: { total: 5, errors: 1, warnings: 1, logs: 1, netSent: 1, netReceived: 1 } },
    { tabId: 777, url: 'https://other.dev/x', title: 'Other Site', active: false, enabled: true, counts: { total: 12, errors: 2, warnings: 0, logs: 4, netSent: 3, netReceived: 3 } }
  ];

  const calls = { set: [], created: [] };
  const messageListeners = [];
  globalThis.chrome = {
    runtime: {
      onMessage: { addListener(fn) { messageListeners.push(fn); globalThis.__onMessage = fn; } },
      getURL: (p) => 'chrome-extension://test/' + p,
      openOptionsPage: async () => {},
      sendMessage: async (msg) => {
        // broadcasts (CONSOLE_SCOPE_NEW) must reach registered listeners,
        // exactly like the real runtime does
        if (msg && msg.type === 'CONSOLE_SCOPE_NEW') {
          for (const fn of messageListeners) {
            try { fn(msg, { tab: { id: msg.tabId, url: 'https://example.com/app' } }, () => {}); } catch { /* listener threw */ }
          }
          return { ok: true };
        }
        if (msg.type === 'CONSOLE_SCOPE_STATE') return { ok: true, enabled: true, trusted: false, host: 'example.com', maxBuffer: 1000 };
        if (msg.type === 'CONSOLE_SCOPE_GET') return { ok: true, entries: ENTRIES, counts: { total: ENTRIES.length, errors: 1, warnings: 1, logs: 1, netSent: 1, netReceived: 1 }, maxBuffer: 1000, enabled: true };
        if (msg.type === 'CONSOLE_SCOPE_DASHBOARD') return { ok: true, tabs: DASH_TABS };
        if (msg.type === 'CONSOLE_SCOPE_SET') return { ok: true, enabled: msg.enabled === true, trusted: false };
        if (msg.type === 'CONSOLE_SCOPE_CLEAR') return { ok: true };
        if (msg.type === 'CONSOLE_SCOPE_TRUSTED') return { ok: true, trustedHosts: ['trusted.dev'] };
        return { ok: false, error: 'unknown' };
      }
    },
    storage: {
      local: { get: async (o) => ({ ...o }), set: async (o) => { calls.set.push(o); }, remove: async () => {} },
      sync: {
        get: async (o) => { const r = { ...o }; if ('cs_ignore_v1' in r) r.cs_ignore_v1 = { global: ['NOISY'], sites: {} }; return r; },
        set: async (o) => { calls.set.push(o); }
      },
      session: { get: async (o) => ({ ...o }), set: async () => {} },
      onChanged: { addListener() {} }
    },
    tabs: {
      TAB_ID_NONE: -1,
      get: async (id) => ({ id, incognito: false, url: 'https://example.com/app', title: 'Example App' }),
      query: async () => [{ id: 555, url: 'https://example.com/app', incognito: false, title: 'Example App' }],
      create: async (o) => { calls.created.push(o); return { id: 9 }; },
      remove: async () => {},
      reload: async () => {},
      getCurrent: async () => ({ id: 777 }),
      onUpdated: { addListener() {} },
      onRemoved: { addListener() {} },
      onActivated: { addListener() {} }
    },
    action: {
      openPopup: async () => {},
      setTitle: async () => {},
      setBadgeText: async () => {},
      setBadgeBackgroundColor: async () => {},
      onClicked: { addListener() {} }
    },
    windows: { getCurrent: async () => ({ id: 1 }), getAll: async () => [] },
    extension: { isAllowedIncognitoAccess: (cb) => cb(true) },
    devtools: undefined,
    webRequest: { onErrorOccurred: { addListener() {} }, onCompleted: { addListener() {} } }
  };
  globalThis.__calls = calls;
  globalThis.__ENTRIES = ENTRIES;
  globalThis.__DASH = DASH_TABS;
})();
