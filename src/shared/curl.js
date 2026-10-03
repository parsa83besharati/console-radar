/* console-radar / shared body + cURL helpers — pure functions for
   pretty-printing payloads and reproducing requests as curl. */

import { isNetwork } from './format.js';

export function prettyBody(s) {
  if (typeof s !== 'string') return s;
  const t = s.trim();
  if (!t.startsWith('{') && !t.startsWith('[')) return s;
  try { return JSON.stringify(JSON.parse(t), null, 2); } catch { return s; }
}

/**
 * Build a runnable `curl` command for a fetch/XHR entry.
 * `allEntries` is the full buffer — sent/received halves of the
 * same request are paired via requestId.
 */
export function toCurl(e, allEntries) {
  const sent = e.direction === 'sent'
    ? e
    : (allEntries || []).find((x) => x.requestId && x.requestId === e.requestId && x.direction === 'sent');
  const src = sent || e;
  const method = String(src.method || 'GET').toUpperCase();
  const url = String(src.url || e.url || '');
  if (!url) return '';
  const q = (s) => String(s).replace(/'/g, `'\\''`);
  const parts = [];
  if (method !== 'GET') parts.push(`-X ${method}`);
  parts.push(`'${q(url)}'`);
  const headers = src.requestHeaders && typeof src.requestHeaders === 'object' ? src.requestHeaders : {};
  for (const [k, v] of Object.entries(headers)) {
    if (v == null || v === '' || String(k).startsWith(':')) continue;
    parts.push(`-H '${q(k)}: ${q(v)}'`);
  }
  const body = typeof src.requestBodyPreview === 'string' ? src.requestBodyPreview : '';
  if (body && method !== 'GET' && !body.startsWith('[')) parts.push(`--data-raw '${q(body)}'`);
  return `curl ${parts.join(' \\\n  ')}`;
}

export function canCurl(e) {
  return isNetwork(e) && !!e.url && !!e.method &&
    !String(e.transport || '').includes('websocket') &&
    !['SEND', 'MESSAGE', 'CLOSE', 'ERROR', 'CONNECT'].includes(String(e.method).toUpperCase());
}
