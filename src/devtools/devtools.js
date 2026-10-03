/**
 * console-radar / devtools.js
 * Registers the full-page DevTools panel.
 */
try {
  chrome.devtools.panels.create('Console Radar', '', 'src/panel/panel.html', () => {
    // Panel created; panel.js takes over using chrome.devtools.inspectedWindow.tabId.
  });
} catch (err) {
  console.error('[console-radar] failed to create DevTools panel:', err);
}
