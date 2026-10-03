/* console-radar / shared UI helpers — clipboard, alert banner and
   the incognito-access probe. The alert banner markup (#alertBanner /
   #alertAction) exists in both panel.html and popup.html. */

export async function copyText(text) {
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

export function showAlert(html) {
  const b = document.getElementById('alertBanner');
  if (!b) return;
  b.innerHTML = html;
  b.classList.add('show');
  const act = document.getElementById('alertAction');
  if (act) act.addEventListener('click', () => { void chrome.tabs.create({ url: 'chrome://extensions' }).catch(() => {}); });
}

export function hideAlert() {
  const b = document.getElementById('alertBanner');
  if (b) { b.classList.remove('show'); b.innerHTML = ''; }
}

export function isAllowedIncognito() {
  return new Promise((resolve) => {
    try {
      if (!chrome.extension || typeof chrome.extension.isAllowedIncognitoAccess !== 'function') { resolve(true); return; }
      chrome.extension.isAllowedIncognitoAccess((allowed) => resolve(allowed === true));
    } catch { resolve(true); }
  });
}

/**
 * Make a row expandable while remembering the open ids in `openSet`.
 * The stream is rebuilt from scratch on every poll, so the open/closed
 * state has to live in state (not just the DOM) or rows snap shut
 * every few seconds.
 */
export function wireExpand(row, head, entryId, openSet) {
  if (openSet.has(entryId)) row.classList.add('open');
  head.addEventListener('click', (ev) => {
    if (ev.target.closest('[data-act]')) return;
    if (row.classList.toggle('open')) openSet.add(entryId);
    else openSet.delete(entryId);
  });
}
