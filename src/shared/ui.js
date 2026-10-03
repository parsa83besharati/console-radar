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
