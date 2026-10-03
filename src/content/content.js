/**
 * console-radar / content.js
 * Isolated-world bridge. Dormant by DEFAULT: it only injects injected.js
 * (MAIN world) and forwards events after the background confirms capture is
 * enabled for this tab (user opt-in or trusted host).
 */
(() => {
  'use strict';

  const SOURCE_TAG = '__consoleScope';
  let enabled = false;
  let injected = false;

  /** Inject the MAIN-world hook as early as possible. */
  function inject() {
    if (injected) return;
    // Only inject into http(s), file, and blank frames we can access.
    try {
      const proto = location.protocol;
      if (proto !== 'http:' && proto !== 'https:' && proto !== 'file:' && proto !== 'about:') return;
    } catch {
      return;
    }
    try {
      const url = chrome.runtime.getURL('src/content/injected.js');
      const script = document.createElement('script');
      script.src = url;
      script.async = false;
      script.dataset.consoleScope = 'true';
      script.onload = () => script.remove();
      script.onerror = () => script.remove();
      const parent = document.documentElement || document.head || document.body;
      if (parent) {
        parent.prepend(script);
        injected = true;
      } else {
        // Document not ready yet; retry on DOMContentLoaded.
        document.addEventListener('DOMContentLoaded', () => inject(), { once: true });
      }
    } catch {
      // CSP or runtime failure: page simply won't be instrumented.
    }
  }

  function start() {
    if (enabled && injected) return;
    enabled = true;
    inject();
    notifyInit();
  }

  function stop() {
    // Page hooks cannot be unhooked without a reload; we stop forwarding so
    // nothing is collected or stored from this point on.
    enabled = false;
  }

  /** Forward MAIN-world entries to the background service worker (when on). */
  window.addEventListener('message', (event) => {
    try {
      if (!enabled) return;
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data[SOURCE_TAG] !== true || !data.entry) return;
      chrome.runtime.sendMessage({ type: 'CONSOLE_SCOPE_EVENT', entry: data.entry }).catch(() => {
        // Background may be unreachable during unload; safe to ignore.
      });
    } catch {
      // Never throw into page context.
    }
  });

  // The background can enable/disable this tab at any time (popup switch).
  try {
    chrome.runtime.onMessage.addListener((message) => {
      try {
        if (message && message.type === 'CONSOLE_SCOPE_ENABLE_CHANGED') {
          if (message.enabled === true) start();
          else stop();
        }
      } catch { /* ignore */ }
    });
  } catch { /* ignore */ }

  /** Tell background about this context; its reply carries enablement. */
  function notifyInit() {
    try {
      let isTop = false;
      try { isTop = window.self === window.top; } catch { isTop = false; }
      chrome.runtime.sendMessage({
        type: 'CONSOLE_SCOPE_INIT',
        url: String(location.href).slice(0, 2000),
        isTopFrame: isTop
      }).then((res) => {
        try {
          if (res && res.enabled === true) {
            enabled = true;
            inject();
          } else if (isTop) {
            // Stay dormant until the user opts in.
            enabled = enabled && !isTop;
          }
        } catch { /* ignore */ }
      }).catch(() => {});
    } catch { /* ignore */ }
  }

  // Boot gated: ask INIT (which auto-enables trusted hosts) instead of injecting blindly.
  notifyInit();

  // SPA soft-navigations keep the same content script; re-announce on history changes.
  try {
    let lastHref = String(location.href);
    setInterval(() => {
      try {
        const now = String(location.href);
        if (now !== lastHref) {
          lastHref = now;
          injected = false;
          notifyInit();
        }
      } catch { /* ignore */ }
    }, 2000);
  } catch { /* ignore */ }
})();
