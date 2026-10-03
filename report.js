/* Console Radar — colorful HTML/PDF report builder.
   Classic script: exposes window.CRReport for popup/panel exports,
   and self-renders report.html when #reportRoot is present. */
(function () {
  'use strict';

  const CAT = {
    errors: { label: 'Errors', color: '#d92d20', soft: '#fee4e2' },
    warnings: { label: 'Warnings', color: '#dc6803', soft: '#fef0c7' },
    logs: { label: 'Logs & info', color: '#1570ef', soft: '#dbeafe' },
    network: { label: 'Network', color: '#0e9384', soft: '#d1fadf' }
  };
  const ORDER = ['errors', 'warnings', 'logs', 'network'];

  const REPORT_CSS = `
:root { --ink:#101828; --ink-2:#344054; --muted:#667085; --line:#e4e7ec; --bg:#f6f7f9; }
* { box-sizing: border-box; }
body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: var(--ink); background: var(--bg); -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.rp { max-width: 1040px; margin: 0 auto; padding: 24px 22px 56px; }
.rp-toolbar {
  position: sticky; top: 0; z-index: 9;
  display: flex; align-items: center; gap: 12px;
  padding: 10px 18px;
  background: #ffffff; border-bottom: 1px solid var(--line);
}
.rp-toolbar .rp-brand { font-size: 13px; font-weight: 800; letter-spacing: -0.01em; }
.rp-toolbar .rp-count { font-size: 12px; color: var(--muted); }
.rp-toolbar .rp-spacer { flex: 1; }
.rp-btn {
  font: 600 13px/1 ui-sans-serif, system-ui, sans-serif;
  color: #fff; background: linear-gradient(120deg, #0f766e, #2563eb);
  border: 0; border-radius: 9px; padding: 9px 16px; cursor: pointer;
  box-shadow: 0 1px 2px rgba(16,24,40,.16);
}
.rp-btn:hover { filter: brightness(1.06); }
.rp-head {
  border-radius: 16px; padding: 24px 26px;
  color: #fff;
  background: linear-gradient(120deg, #0f766e 0%, #2563eb 52%, #7c3aed 100%);
  box-shadow: 0 8px 24px rgba(37, 99, 235, .18);
}
.rp-head h1 { margin: 0 0 8px; font-size: 24px; letter-spacing: -0.02em; }
.rp-sub { font-size: 13px; line-height: 1.55; opacity: .94; overflow-wrap: anywhere; }
.rp-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin: 18px 0 4px; }
.rp-stat { background: #fff; border: 1px solid var(--line); border-left: 4px solid var(--c, #98a2b3); border-radius: 12px; padding: 12px 14px; }
.rp-stat b { display: block; font-size: 26px; font-weight: 800; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; color: var(--c, var(--ink)); }
.rp-stat span { font-size: 10.5px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
.rp-stat.total { --c: #101828; }
.rp-section { margin-top: 22px; }
.rp-section h2 { display: flex; align-items: center; gap: 9px; margin: 0 0 10px; font-size: 15px; letter-spacing: -0.01em; color: var(--ink); }
.rp-section h2::before { content: ""; width: 10px; height: 10px; border-radius: 50%; background: var(--c); flex-shrink: 0; }
.rp-count-pill { font-size: 11px; font-weight: 800; background: var(--c); color: #fff; padding: 2px 9px; border-radius: 999px; }
.rp-entry { background: #fff; border: 1px solid var(--line); border-left: 3px solid var(--c); border-radius: 10px; padding: 9px 12px; margin-bottom: 8px; break-inside: avoid; page-break-inside: avoid; }
.rp-line1 { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; }
.rp-badge { font-size: 9.5px; font-weight: 800; letter-spacing: 0.05em; text-transform: uppercase; background: var(--c); color: #fff; padding: 2.5px 8px; border-radius: 6px; }
.rp-time { font-family: ui-monospace, Consolas, "Courier New", monospace; font-size: 11px; color: var(--muted); font-variant-numeric: tabular-nums; }
.rp-msg { margin-top: 5px; font-family: ui-monospace, Consolas, "Courier New", monospace; font-size: 12.5px; line-height: 1.5; color: var(--ink-2); white-space: pre-wrap; overflow-wrap: anywhere; }
.rp-meta { margin-top: 4px; font-family: ui-monospace, Consolas, "Courier New", monospace; font-size: 11px; color: var(--muted); overflow-wrap: anywhere; }
.rp-entry details { margin-top: 6px; }
.rp-entry summary { font-size: 11px; font-weight: 700; color: var(--muted); cursor: pointer; user-select: none; }
.rp-stack { margin: 6px 0 0; padding: 9px 11px; font-family: ui-monospace, Consolas, "Courier New", monospace; font-size: 11px; line-height: 1.5; color: #e2e8f0; background: #0f172a; border-radius: 8px; white-space: pre-wrap; overflow-wrap: anywhere; }
.rp-note { font-size: 12.5px; color: var(--muted); background: #fff; border: 1px dashed var(--line); border-radius: 10px; padding: 12px 14px; }
.rp-foot { margin-top: 26px; font-size: 11px; color: var(--muted); text-align: center; }
@media print {
  @page { margin: 12mm; }
  .rp-toolbar { display: none !important; }
  body { background: #fff; }
  .rp { max-width: none; padding: 0; }
  .rp-head { box-shadow: none; }
  .rp-entry, .rp-stat { break-inside: avoid; page-break-inside: avoid; }
  .rp-section h2 { break-after: avoid; page-break-after: avoid; }
  .rp-stack { color: #0f172a; background: #f1f5f9; border: 1px solid #cbd5e1; }
}
`;

  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function fmtTime(t) {
    try {
      const d = new Date(t);
      const p = (n, l = 2) => String(n).padStart(l, '0');
      return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
    } catch { return ''; }
  }

  function groupOf(e) {
    if (e.group && CAT[e.group]) return e.group;
    if (e.category === 'error' || e.kind === 'network-error' || e.kind === 'resource-error') return 'errors';
    if (e.category === 'warning') return 'warnings';
    if (e.category === 'network-sent' || e.category === 'network-received') return 'network';
    return 'logs';
  }

  function stripProto(u) {
    return String(u).replace(/^https?:\/\//, '').slice(0, 140);
  }

  function entryHtml(e) {
    const g = groupOf(e);
    const c = CAT[g] || CAT.logs;
    const label = String(e.label || '').slice(0, 16) || (g === 'logs' ? 'LOG' : g.toUpperCase());
    const msg = String(e.msg || e.preview || e.message || '(no message)');
    const meta = [];
    if (g === 'network') {
      const parts = [];
      if (e.method) parts.push(String(e.method).toUpperCase());
      if (e.status !== undefined && e.status !== null && e.status !== '') parts.push(String(e.status) + (e.statusText ? ` ${e.statusText}` : ''));
      if (e.dur !== undefined && e.dur !== null) parts.push(`${e.dur} ms`);
      if (parts.length) meta.push(parts.join(' · '));
      if (e.url) meta.push(stripProto(e.url));
      else if (e.src) meta.push(e.src);
    } else if (e.src) {
      meta.push(e.src);
    } else if (e.url) {
      meta.push(stripProto(e.url));
    }
    if (e.top === false) meta.push('iframe');
    return `<div class="rp-entry" style="--c:${c.color}">` +
      `<div class="rp-line1"><span class="rp-badge">${esc(label)}</span><span class="rp-time">${esc(fmtTime(e.t))}</span></div>` +
      `<div class="rp-msg">${esc(msg)}</div>` +
      (meta.length ? `<div class="rp-meta">${meta.map(esc).join(' &middot; ')}</div>` : '') +
      (e.stack ? `<details><summary>Stack trace</summary><pre class="rp-stack">${esc(e.stack)}</pre></details>` : '') +
      `</div>`;
  }

  function buildBody(data) {
    const entries = Array.isArray(data.entries) ? data.entries : [];
    const counts = { errors: 0, warnings: 0, logs: 0, network: 0 };
    for (const e of entries) {
      const g = groupOf(e);
      counts[g] = (counts[g] || 0) + 1;
    }
    const date = new Date(data.exportedAt || Date.now());
    const stats = ORDER.filter((g) => counts[g] > 0)
      .map((g) => `<div class="rp-stat" style="--c:${CAT[g].color}"><b>${counts[g]}</b><span>${CAT[g].label}</span></div>`)
      .join('') +
      `<div class="rp-stat total"><b>${entries.length}</b><span>Total</span></div>`;
    const sections = ORDER.map((g) => {
      const items = entries.filter((e) => groupOf(e) === g);
      if (items.length === 0) return '';
      return `<section class="rp-section" style="--c:${CAT[g].color}">` +
        `<h2>${CAT[g].label}<span class="rp-count-pill">${items.length}</span></h2>` +
        items.map(entryHtml).join('') +
        `</section>`;
    }).join('');
    const trunc = data.total && data.total > entries.length
      ? `<p class="rp-note">Showing ${entries.length} of ${data.total} entries (report cap: 2000).</p>`
      : '';
    return `<div class="rp">` +
      `<header class="rp-head">` +
      `<h1>Console Radar report</h1>` +
      `<div class="rp-sub">${esc(data.site || 'unknown site')}${data.url ? ` — ${esc(data.url)}` : ''}</div>` +
      `<div class="rp-sub">${esc(date.toLocaleString())} · filter: ${esc(data.filter || 'all')}${data.tabId != null && data.tabId !== undefined ? ` · tab #${esc(data.tabId)}` : ''} · ${entries.length} entries</div>` +
      `</header>` +
      `<div class="rp-stats">${stats}</div>` +
      trunc +
      (sections || `<p class="rp-note">No entries matched the selected categories.</p>`) +
      `<footer class="rp-foot">Generated by Console Radar · ${esc(date.toISOString())}</footer>` +
      `</div>`;
  }

  function buildDocument(data) {
    const title = `Console Radar report${data && data.site ? ` — ${data.site}` : ''}`;
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" />` +
      `<meta name="viewport" content="width=device-width, initial-scale=1" />` +
      `<title>${esc(title)}</title><style>${REPORT_CSS}</style></head>` +
      `<body>${buildBody(data)}</body></html>`;
  }

  window.CRReport = { buildBody, buildDocument, REPORT_CSS };

  /* report.html page bootstrap */
  if (typeof document !== 'undefined' && document.getElementById('reportRoot')) {
    const styleEl = document.getElementById('rpStyle');
    if (styleEl) styleEl.textContent = REPORT_CSS;
    (async () => {
      const root = document.getElementById('reportRoot');
      try {
        const got = await chrome.storage.session.get('reportData');
        const data = got && got.reportData;
        if (!data || !Array.isArray(data.entries)) throw new Error('no report data');
        root.innerHTML = buildBody(data);
        document.title = `Console Radar report${data.site ? ` — ${data.site}` : ''}`;
        const cnt = document.getElementById('rpCount');
        if (cnt) cnt.textContent = `${data.entries.length} of ${data.total || data.entries.length} entries`;
        try { await chrome.storage.session.remove('reportData'); } catch { /* ignore */ }
      } catch {
        root.innerHTML = `<div class="rp"><p class="rp-note">No report data found — export again from Console Radar: <b>Export → PDF / print…</b></p></div>`;
      }
      const btn = document.getElementById('rpPrint');
      if (btn) btn.addEventListener('click', () => window.print());
    })();
  }
})();
