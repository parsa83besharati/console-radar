/**
 * console-radar / injected.js
 * Runs in the page's MAIN world. Hooks console.*, errors, fetch, XHR,
 * WebSocket, and resource load failures, then forwards structured entries
 * to the isolated content script via window.postMessage.
 *
 * Loaded via a <script> tag injected by content.js so it shares the page's
 * JS realm. No chrome.* APIs are used here.
 */
(() => {
  'use strict';

  // Guard against double-injection (SPA navigations, duplicate script tags).
  if (window.__consoleScopeInjected) return;
  Object.defineProperty(window, '__consoleScopeInjected', {
    value: true,
    writable: false,
    configurable: false
  });

  const MAX_STRING = 2000;
  const MAX_BODY_PREVIEW = 10000;
  const MAX_DEPTH = 4;

  const pageUrl = () => {
    try {
      return String(location.href).slice(0, 500);
    } catch {
      return '';
    }
  };

  const isTop = (() => {
    try {
      return window.self === window.top;
    } catch {
      return false;
    }
  })();

  function uid() {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
      }
    } catch { /* fall through */ }
    return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function truncate(str, max = MAX_STRING) {
    if (typeof str !== 'string') return str;
    return str.length > max ? str.slice(0, max) + `… (+${str.length - max} chars)` : str;
  }

  /**
   * Safely serialize an arbitrary value for transport + display.
   * Handles circular refs, DOM nodes, functions, Errors, BigInt, etc.
   */
  function serialize(value, depth = 0, seen = new WeakSet()) {
    if (value === null || value === undefined) return value;
    const t = typeof value;
    if (t === 'string') return truncate(value);
    if (t === 'number' || t === 'boolean' || t === 'bigint') return String(value);
    if (t === 'function') return `[function ${value.name || 'anonymous'}]`;
    if (t === 'symbol') return String(value);
    if (depth >= MAX_DEPTH) return '[depth limit]';
    if (seen.has(value)) return '[circular]';

    try {
      if (value instanceof Error) {
        return {
          __type: 'Error',
          name: value.name,
          message: truncate(String(value.message || '')),
          stack: truncate(String(value.stack || ''), 4000)
        };
      }
      // DOM nodes: never dump the whole tree.
      if (typeof Node !== 'undefined' && value instanceof Node) {
        const el = value;
        const desc = el.nodeType === 1
          ? `<${String(el.tagName).toLowerCase()}${el.id ? `#${el.id}` : ''}${el.className ? `.${String(el.className).split(/\s+/).slice(0, 3).join('.')}` : ''}>`
          : `[${el.nodeName || 'Node'}]`;
        return { __type: 'DOMNode', preview: desc, text: truncate(String(el.textContent || '').trim().slice(0, 300)) };
      }
      if (value instanceof Event) {
        return { __type: 'Event', type: value.type, preview: truncate(String(value)) };
      }
      if (typeof Request !== 'undefined' && value instanceof Request) {
        return { __type: 'Request', url: truncate(value.url, 1000), method: value.method };
      }
      if (typeof Response !== 'undefined' && value instanceof Response) {
        return { __type: 'Response', status: value.status, url: truncate(value.url, 1000) };
      }
    } catch { /* ignore introspection failures */ }

    if (typeof value === 'object') {
      seen.add(value);
      try {
        if (Array.isArray(value)) {
          return value.slice(0, 50).map((v) => serialize(v, depth + 1, seen));
        }
        if (value instanceof Map) {
          return { __type: 'Map', entries: [...value.entries()].slice(0, 25).map(([k, v]) => [serialize(k, depth + 1, seen), serialize(v, depth + 1, seen)]) };
        }
        if (value instanceof Set) {
          return { __type: 'Set', values: [...value.values()].slice(0, 25).map((v) => serialize(v, depth + 1, seen)) };
        }
        if (value instanceof ArrayBuffer) return { __type: 'ArrayBuffer', byteLength: value.byteLength };
        if (typeof Uint8Array !== 'undefined' && value instanceof Uint8Array) {
          return { __type: 'Uint8Array', length: value.length, preview: `[${[...value.slice(0, 32)].join(',')}${value.length > 32 ? ',…' : ''}]` };
        }
        const out = {};
        const keys = Object.keys(value).slice(0, 50);
        for (const k of keys) {
          try {
            out[k] = serialize(value[k], depth + 1, seen);
          } catch {
            out[k] = '[unserializable]';
          }
        }
        return out;
      } catch {
        try { return truncate(String(value)); } catch { return '[unserializable]'; }
      }
    }
    try { return truncate(String(value)); } catch { return '[unserializable]'; }
  }

  function oneLinePreview(serialized) {
    try {
      const s = typeof serialized === 'string' ? serialized : JSON.stringify(serialized);
      const flat = String(s ?? '').replace(/\s+/g, ' ').trim();
      return truncate(flat, 500);
    } catch {
      return '[preview unavailable]';
    }
  }

  function captureStack() {
    try {
      const err = new Error();
      const stack = String(err.stack || '').split('\n');
      // Drop this helper + wrapper frames.
      return truncate(stack.slice(3, 8).join('\n'), 3000);
    } catch {
      return '';
    }
  }

  function emit(entry) {
    try {
      window.postMessage({ __consoleScope: true, entry }, '*');
    } catch { /* never break the page */ }
  }

  function baseEntry(kind, category) {
    return {
      id: uid(),
      kind,           // 'console' | 'error' | 'network-sent' | 'network-received' | 'network-error' | 'resource-error'
      category,       // 'error' | 'warning' | 'log' | 'info' | 'debug' | 'network-sent' | 'network-received'
      timestamp: Date.now(),
      isoTime: new Date().toISOString(),
      pageUrl: pageUrl(),
      isTopFrame: isTop
    };
  }

  /* ------------------------------------------------------------------ */
  /* console.* hooks                                                     */
  /* ------------------------------------------------------------------ */
  const LEVEL_TO_CATEGORY = {
    error: 'error',
    warn: 'warning',
    log: 'log',
    info: 'info',
    debug: 'debug'
  };

  function hookConsole() {
    const methods = ['log', 'info', 'warn', 'error', 'debug'];
    for (const method of methods) {
      let original;
      try {
        original = console[method] ? console[method].bind(console) : (...a) => console.log(...a);
      } catch {
        continue;
      }
      try {
        console[method] = function hooked(...args) {
          try {
            original(...args);
          } catch { /* ignore */ }
          try {
            const serialized = args.map((a) => serialize(a));
            emit({
              ...baseEntry('console', LEVEL_TO_CATEGORY[method] || 'log'),
              level: method,
              args: serialized,
              preview: serialized.map(oneLinePreview).join('  ').slice(0, 600) || '(no arguments)',
              stack: method === 'error' || method === 'warn' ? captureStack() : undefined
            });
          } catch { /* never throw into page code */ }
        };
      } catch { /* read-only console: skip */ }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Uncaught errors                                                     */
  /* ------------------------------------------------------------------ */
  function hookErrors() {
    // Classic script errors. Use capture so resource errors are visible too
    // (distinguished below by target !== window).
    window.addEventListener('error', (event) => {
      try {
        const target = event.target;
        const isResourceError = target && target !== window && !(target instanceof Window);
        if (isResourceError) {
          const el = target;
          emit({
            ...baseEntry('resource-error', 'error'),
            level: 'error',
            message: `Failed to load ${el.tagName || 'resource'}: ${(el.src || el.href || el.currentSrc || '').toString().slice(0, 1000)}`,
            tagName: el.tagName || '',
            resourceUrl: truncate(String(el.src || el.href || el.currentSrc || ''), 1000),
            preview: `Failed to load ${el.tagName || 'resource'}: ${(el.src || el.href || '').toString().slice(0, 300)}`,
            stack: undefined
          });
          return;
        }
        emit({
          ...baseEntry('error', 'error'),
          level: 'error',
          message: truncate(String(event.message || 'Uncaught error'), 2000),
          filename: truncate(String(event.filename || ''), 1000),
          lineno: event.lineno ?? null,
          colno: event.colno ?? null,
          stack: truncate(String((event.error && event.error.stack) || ''), 4000) || undefined,
          preview: truncate(String(event.message || 'Uncaught error'), 600)
        });
      } catch { /* ignore */ }
    }, true);

    window.addEventListener('unhandledrejection', (event) => {
      try {
        const reason = event.reason;
        const message = reason instanceof Error
          ? `${reason.name}: ${reason.message}`
          : oneLinePreview(serialize(reason));
        emit({
          ...baseEntry('error', 'error'),
          level: 'error',
          message: truncate(`Unhandled promise rejection: ${message}`, 2000),
          stack: truncate(String((reason && reason.stack) || ''), 4000) || undefined,
          rejection: serialize(reason),
          preview: truncate(`Unhandled rejection: ${message}`, 600)
        });
      } catch { /* ignore */ }
    });
  }

  /* ------------------------------------------------------------------ */
  /* fetch hook                                                          */
  /* ------------------------------------------------------------------ */
  function bodyPreview(body) {
    if (body == null) return undefined;
    try {
      if (typeof body === 'string') return truncate(body, MAX_BODY_PREVIEW);
      if (body instanceof URLSearchParams) return truncate(body.toString(), MAX_BODY_PREVIEW);
      if (body instanceof FormData) return '[FormData]';
      if (body instanceof Blob) return `[Blob type=${body.type || '?'} size=${body.size}]`;
      if (body instanceof ArrayBuffer) return `[ArrayBuffer ${body.byteLength} bytes]`;
      if (ArrayBuffer.isView(body)) return `[Binary ${body.byteLength} bytes]`;
      if (typeof Request !== 'undefined' && body instanceof Request) return `[Request ${body.method} ${body.url}]`;
      return truncate(JSON.stringify(serialize(body)), MAX_BODY_PREVIEW);
    } catch {
      return '[body preview unavailable]';
    }
  }

  function hookFetch() {
    if (typeof window.fetch !== 'function') return;
    const originalFetch = window.fetch.bind(window);
    window.fetch = async function hookedFetch(input, init = {}) {
      let url = '';
      let method = 'GET';
      try {
        if (typeof Request !== 'undefined' && input instanceof Request) {
          url = input.url;
          method = input.method || init.method || 'GET';
        } else {
          url = String(input);
          method = init.method || 'GET';
        }
      } catch {
        url = '[unknown url]';
      }
      const requestId = uid();
      const start = performance.now();
      const startedAt = Date.now();
      let reqBody;
      try { reqBody = bodyPreview(init.body ?? (typeof Request !== 'undefined' && input instanceof Request ? undefined : undefined)); } catch { reqBody = undefined; }

      emit({
        ...baseEntry('network-sent', 'network-sent'),
        direction: 'sent',
        transport: 'fetch',
        requestId,
        method: String(method).toUpperCase(),
        url: truncate(url, 2000),
        requestHeaders: serialize(init.headers || {}),
        requestBodyPreview: reqBody,
        timestamp: startedAt,
        isoTime: new Date(startedAt).toISOString(),
        preview: `${String(method).toUpperCase()} ${truncate(url, 300)}`
      });

      try {
        const response = await originalFetch(input, init);
        const durationMs = Math.round(performance.now() - start);
        let respPreview;
        let sizeBytes;
        try {
          const len = Number(response.headers.get('content-length'));
          if (Number.isFinite(len) && len > 0) sizeBytes = len;
        } catch { /* no content-length */ }
        try {
          const clone = response.clone();
          const ct = (clone.headers.get('content-type') || '').toLowerCase();
          if (ct.includes('json') || ct.includes('text') || ct.includes('javascript') || ct.includes('xml') || ct.includes('urlencoded') || ct === '') {
            const text = await clone.text();
            respPreview = truncate(text, MAX_BODY_PREVIEW);
            if (sizeBytes == null) sizeBytes = new Blob([text]).size;
          } else {
            const n = await clone.blob().then((b) => b.size).catch(() => null);
            if (typeof n === 'number') sizeBytes = n;
            respPreview = `[${ct || 'binary'} ${sizeBytes != null ? sizeBytes : '?'} bytes]`;
          }
        } catch {
          respPreview = '[response preview unavailable]';
        }
        emit({
          ...baseEntry('network-received', 'network-received'),
          direction: 'received',
          transport: 'fetch',
          requestId,
          method: String(method).toUpperCase(),
          url: truncate(url, 2000),
          status: response.status,
          statusText: truncate(String(response.statusText || ''), 200),
          ok: response.ok,
          durationMs,
          sizeBytes,
          responseBodyPreview: respPreview,
          preview: `${response.status} ${truncate(url, 300)} (${durationMs}ms)`
        });
        return response;
      } catch (err) {
        const durationMs = Math.round(performance.now() - start);
        emit({
          ...baseEntry('network-error', 'error'),
          direction: 'received',
          transport: 'fetch',
          requestId,
          method: String(method).toUpperCase(),
          url: truncate(url, 2000),
          status: 0,
          durationMs,
          message: truncate(`fetch failed: ${err && err.message ? err.message : String(err)}`, 1000),
          preview: `FAILED ${String(method).toUpperCase()} ${truncate(url, 300)} — ${truncate(String((err && err.message) || err), 150)}`
        });
        throw err;
      }
    };
  }

  /* ------------------------------------------------------------------ */
  /* XHR hook                                                            */
  /* ------------------------------------------------------------------ */
  function hookXHR() {
    if (typeof window.XMLHttpRequest !== 'function') return;
    const OriginalXHR = window.XMLHttpRequest;
    const openMap = new WeakMap();

    window.XMLHttpRequest = function HookedXHR() {
      const xhr = new OriginalXHR();
      const meta = { requestId: uid(), method: 'GET', url: '', headers: {}, start: 0, startedAt: 0 };
      openMap.set(xhr, meta);

      const origOpen = xhr.open;
      xhr.open = function (method, url, ...rest) {
        meta.method = String(method || 'GET').toUpperCase();
        try { meta.url = String(url); } catch { meta.url = '[unknown]'; }
        return origOpen.call(xhr, method, url, ...rest);
      };

      const origSetHeader = xhr.setRequestHeader;
      xhr.setRequestHeader = function (name, value) {
        try { meta.headers[String(name)] = String(value).slice(0, 500); } catch { /* ignore */ }
        return origSetHeader.call(xhr, name, value);
      };

      const origSend = xhr.send;
      xhr.send = function (body) {
        meta.start = performance.now();
        meta.startedAt = Date.now();
        emit({
          ...baseEntry('network-sent', 'network-sent'),
          direction: 'sent',
          transport: 'xhr',
          requestId: meta.requestId,
          method: meta.method,
          url: truncate(meta.url, 2000),
          requestHeaders: serialize(meta.headers),
          requestBodyPreview: bodyPreview(body),
          timestamp: meta.startedAt,
          isoTime: new Date(meta.startedAt).toISOString(),
          preview: `${meta.method} ${truncate(meta.url, 300)}`
        });

        const onDone = () => {
          try {
            const durationMs = Math.round(performance.now() - meta.start);
            const status = xhr.status ?? 0;
            let respPreview;
            let sizeBytes;
            try {
              const len = Number(xhr.getResponseHeader('content-length'));
              if (Number.isFinite(len) && len > 0) sizeBytes = len;
            } catch { /* no content-length */ }
            try {
              const rt = xhr.responseType;
              if (!rt || rt === 'text' || rt === 'json') {
                const text = String(xhr.responseText || '');
                respPreview = truncate(text.slice(0, MAX_BODY_PREVIEW), MAX_BODY_PREVIEW);
                if (sizeBytes == null) sizeBytes = new Blob([text]).size;
              } else {
                respPreview = `[${rt || 'binary'} response]`;
              }
            } catch { respPreview = '[response preview unavailable]'; }
            if (status === 0) {
              emit({
                ...baseEntry('network-error', 'error'),
                direction: 'received',
                transport: 'xhr',
                requestId: meta.requestId,
                method: meta.method,
                url: truncate(meta.url, 2000),
                status: 0,
                durationMs,
                message: 'XHR failed or was blocked (status 0)',
                preview: `FAILED ${meta.method} ${truncate(meta.url, 300)}`
              });
            } else {
              emit({
                ...baseEntry('network-received', 'network-received'),
                direction: 'received',
                transport: 'xhr',
                requestId: meta.requestId,
                method: meta.method,
                url: truncate(meta.url, 2000),
                status,
                statusText: truncate(String(xhr.statusText || ''), 200),
                ok: status >= 200 && status < 400,
                durationMs,
                sizeBytes,
                responseBodyPreview: respPreview,
                preview: `${status} ${truncate(meta.url, 300)} (${durationMs}ms)`
              });
            }
          } catch { /* ignore */ }
        };
        xhr.addEventListener('load', onDone, { once: true });
        xhr.addEventListener('error', onDone, { once: true });
        xhr.addEventListener('abort', onDone, { once: true });
        xhr.addEventListener('timeout', onDone, { once: true });
        return origSend.call(xhr, body);
      };
      return xhr;
    };
    window.XMLHttpRequest.prototype = OriginalXHR.prototype;
    try {
      Object.setPrototypeOf(window.XMLHttpRequest, OriginalXHR);
      for (const k of ['UNSENT', 'OPENED', 'HEADERS_RECEIVED', 'LOADING', 'DONE']) {
        try { window.XMLHttpRequest[k] = OriginalXHR[k]; } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }

  /* ------------------------------------------------------------------ */
  /* WebSocket hook                                                      */
  /* ------------------------------------------------------------------ */
  function wsPreview(data) {
    try {
      if (typeof data === 'string') return truncate(data, MAX_BODY_PREVIEW);
      if (data instanceof Blob) return `[Blob ${data.size} bytes type=${data.type || '?'}]`;
      if (data instanceof ArrayBuffer) return `[ArrayBuffer ${data.byteLength} bytes]`;
      if (ArrayBuffer.isView(data)) return `[Binary ${data.byteLength} bytes]`;
      return truncate(JSON.stringify(serialize(data)), 2000);
    } catch {
      return '[message preview unavailable]';
    }
  }

  function hookWebSocket() {
    if (typeof window.WebSocket !== 'function') return;
    const OriginalWS = window.WebSocket;

    window.WebSocket = function HookedWebSocket(url, protocols) {
      const ws = protocols === undefined ? new OriginalWS(url) : new OriginalWS(url, protocols);
      const socketId = uid();
      let urlStr = '';
      try { urlStr = String(url); } catch { urlStr = '[unknown ws url]'; }

      emit({
        ...baseEntry('network-sent', 'network-sent'),
        direction: 'sent',
        transport: 'websocket',
        requestId: socketId,
        method: 'CONNECT',
        url: truncate(urlStr, 2000),
        preview: `WS CONNECT ${truncate(urlStr, 300)}`
      });

      const origSend = ws.send;
      ws.send = function (data) {
        try {
          emit({
            ...baseEntry('network-sent', 'network-sent'),
            direction: 'sent',
            transport: 'websocket',
            requestId: socketId,
            method: 'SEND',
            url: truncate(urlStr, 2000),
            requestBodyPreview: wsPreview(data),
            preview: `WS SEND → ${truncate(urlStr, 200)}: ${truncate(wsPreview(data) || '', 200)}`
          });
        } catch { /* ignore */ }
        return origSend.call(ws, data);
      };

      ws.addEventListener('message', (event) => {
        try {
          const read = (text) => emit({
            ...baseEntry('network-received', 'network-received'),
            direction: 'received',
            transport: 'websocket',
            requestId: socketId,
            method: 'MESSAGE',
            url: truncate(urlStr, 2000),
            status: 101,
            responseBodyPreview: truncate(String(text), MAX_BODY_PREVIEW),
            preview: `WS RECV ← ${truncate(urlStr, 150)}: ${truncate(String(text), 200)}`
          });
          const data = event.data;
          if (typeof data === 'string') {
            read(data);
          } else if (data instanceof Blob) {
            data.text().then(read).catch(() => read(`[Blob ${data.size} bytes]`));
          } else if (data instanceof ArrayBuffer) {
            read(`[ArrayBuffer ${data.byteLength} bytes]`);
          } else {
            read(wsPreview(data));
          }
        } catch { /* ignore */ }
      });

      ws.addEventListener('error', () => {
        try {
          emit({
            ...baseEntry('network-error', 'error'),
            direction: 'received',
            transport: 'websocket',
            requestId: socketId,
            method: 'ERROR',
            url: truncate(urlStr, 2000),
            message: `WebSocket error: ${truncate(urlStr, 500)}`,
            preview: `WS ERROR ${truncate(urlStr, 300)}`
          });
        } catch { /* ignore */ }
      });

      ws.addEventListener('close', (event) => {
        try {
          emit({
            ...baseEntry('network-received', 'network-received'),
            direction: 'received',
            transport: 'websocket',
            requestId: socketId,
            method: 'CLOSE',
            url: truncate(urlStr, 2000),
            status: event.code || 0,
            responseBodyPreview: truncate(`Closed code=${event.code} reason=${event.reason || ''} clean=${event.wasClean}`, 500),
            preview: `WS CLOSE ${truncate(urlStr, 200)} (code ${event.code})`
          });
        } catch { /* ignore */ }
      });

      return ws;
    };
    window.WebSocket.prototype = OriginalWS.prototype;
    try {
      Object.setPrototypeOf(window.WebSocket, OriginalWS);
      for (const k of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) {
        try { window.WebSocket[k] = OriginalWS[k]; } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }

  /* ------------------------------------------------------------------ */
  /* boot                                                                */
  /* ------------------------------------------------------------------ */
  try {
    hookConsole();
    hookErrors();
    hookFetch();
    hookXHR();
    hookWebSocket();
    emit({
      ...baseEntry('console', 'info'),
      level: 'info',
      args: [{ __type: 'notice', preview: 'console-radar attached' }],
      preview: 'console-radar attached — capturing console, errors & network',
      system: true
    });
  } catch {
    // Never let instrumentation break the host page.
  }
})();
