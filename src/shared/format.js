/* console-radar / shared format + entry helpers — pure functions
   (no DOM, no state) used by panel.js, popup.js, options.js and
   report.js. */

import { THEMES } from './constants.js';

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

export function formatTime(ts) {
  try {
    const d = new Date(ts);
    const p = (n, l = 2) => String(n).padStart(l, '0');
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
  } catch { return ''; }
}

export function badgeLabel(e) {
  if (e.category === 'error' || e.kind === 'network-error') return e.transport?.startsWith('webrequest') ? 'NET ERR' : (e.level || e.method || 'ERROR');
  if (e.category === 'warning') return 'WARN';
  if (e.category === 'network-sent') return e.method === 'SEND' || e.method === 'CONNECT' ? 'WS' : (e.method || 'SENT');
  if (e.category === 'network-received') return e.method === 'MESSAGE' || e.method === 'CLOSE' ? 'WS' : String(e.status ?? 'NET');
  return (e.level || e.category || 'LOG').toUpperCase();
}

export function severityRank(e) {
  if (e.category === 'error') return 0;
  if (e.category === 'warning') return 1;
  if (e.kind === 'resource-error' || e.kind === 'network-error') return 2;
  if (e.category === 'info') return 3;
  if (e.category === 'network-sent' || e.category === 'network-received') return 4;
  return 5;
}

export function isNetwork(e) {
  return String(e.kind || '').startsWith('network') || e.kind === 'resource-error';
}

export function groupOf(e) {
  if (e.category === 'error' || e.kind === 'network-error' || e.kind === 'resource-error') return 'errors';
  if (e.category === 'warning') return 'warnings';
  if (e.category === 'network-sent' || e.category === 'network-received') return 'network';
  return 'logs';
}

export function sourceOf(e) {
  if (e.filename) return `${e.filename}${e.lineno != null ? ':' + e.lineno : ''}${e.colno != null ? ':' + e.colno : ''}`;
  const u = e.url || e.pageUrl || '';
  return u ? String(u).replace(/^https?:\/\//, '').slice(0, 90) : '';
}

export function metaOf(e) {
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

/** Map legacy playful theme values to the enterprise set. */
export function normalizeTheme(t) {
  if (THEMES.includes(t)) return t;
  if (t === 'dark' || t === 'dracula' || t === 'nord') return 'enterprise-dark';
  if (t === 'light') return 'enterprise';
  return 'system';
}

/** Sort a copy of `list` by the "newest" | "oldest" | "severity" key. */
export function sorted(list, sort) {
  const arr = [...list];
  if (sort === 'oldest') arr.sort((a, b) => a.timestamp - b.timestamp);
  else if (sort === 'severity') arr.sort((a, b) => severityRank(a) - severityRank(b) || b.timestamp - a.timestamp);
  else arr.sort((a, b) => b.timestamp - a.timestamp);
  return arr;
}

/** Human-readable byte size for the network waterfall. */
export function formatBytes(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return '';
  if (v < 1024) return `${v} B`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(v < 10240 ? 1 : 0)} kB`;
  return `${(v / 1048576).toFixed(1)} MB`;
}

/**
 * Pick a readable tick interval (1/2/5 x 10^n ms) covering `span`,
 * and return the tick offsets in ms. Keeps the waterfall axis legible
 * instead of printing raw percentages.
 */
export function timeTicks(span, target = 5) {
  const s = Math.max(Number(span) || 0, 1);
  const rough = s / Math.max(target, 1);
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const out = [];
  for (let t = 0; t <= s + step * 0.001; t += step) out.push(Math.round(t));
  return { step, ticks: out };
}

/** Format a tick offset for the axis label (ms below a second, else s). */
export function formatTick(ms) {
  const v = Number(ms) || 0;
  if (v < 1000) return `${Math.round(v)}ms`;
  const s = v / 1000;
  return `${Number.isInteger(s) ? s : s.toFixed(1)}s`;
}
