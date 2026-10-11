/* console-radar / shared har.js — HAR 1.2 export.
 *
 * Pure builder: takes Console Radar entries and produces a HAR 1.2
 * log object. Sent/received halves are paired by requestId so each
 * exchange becomes one HAR entry (startDateTime, timings, response
 * body/size), which is what every HAR viewer expects.
 *
 * NOTE: HAR files can contain request/response bodies and headers,
 * which may be sensitive. The export only includes what was already
 * captured for the current tab, and users export it explicitly.
 */

import { groupOf, isNetwork } from './format.js';

const HAR_VERSION = '1.2';

function headersToArray(h) {
  if (!h || typeof h !== 'object') return [];
  return Object.entries(h)
    .filter(([k]) => !String(k).startsWith(':'))
    .map(([name, value]) => ({ name: String(name), value: String(value ?? '') }));
}

/** Group entries into request/response pairs keyed by requestId. */
export function pairEntries(entries) {
  const pairs = new Map();
  for (const e of entries) {
    if (!e.requestId) continue;
    const key = String(e.requestId);
    let p = pairs.get(key);
    if (!p) { p = { sent: null, recv: null, err: null }; pairs.set(key, p); }
    if (e.kind === 'network-error') { if (!p.err) p.err = e; }
    else if (e.direction === 'sent') { if (!p.sent) p.sent = e; }
    else if (!p.recv) p.recv = e;
  }
  // received-without-sent (e.g. webRequest-observed) still counts
  for (const e of entries) {
    if (e.requestId || e.direction !== 'received' || !isNetwork(e)) continue;
    const key = `orphan:${e.id}`;
    pairs.set(key, { sent: null, recv: e, err: null });
  }
  return pairs;
}

function harEntry(pair, fallbackUrl) {
  const sent = pair.sent;
  const recv = pair.recv || pair.err;
  const src = { ...(sent || {}), ...(recv || {}) };
  const url = src.url || fallbackUrl || '';
  if (!url) return null;
  const started = new Date(sent ? sent.timestamp : (recv ? recv.timestamp : Date.now()));
  const durMs = Number(src.durationMs) || 0;
  const size = Number(src.sizeBytes) || 0;
  const status = Number(src.status) || 0;
  const isErr = !!pair.err || status === 0;

  const res = {
    status: isErr ? 0 : status,
    statusText: src.statusText || (isErr ? 'Failed' : ''),
    httpVersion: 'HTTP/1.1',
    cookies: [],
    headers: headersToArray(src.responseHeaders),
    content: {
      size,
      mimeType: src.responseContentType || 'application/octet-stream'
    },
    redirectURL: '',
    headersSize: -1,
    bodySize: size,
    _transferSize: size
  };
  if (src.responseBodyPreview && !String(src.responseBodyPreview).startsWith('[')) {
    res.content.text = String(src.responseBodyPreview);
    res.content.size = size || String(src.responseBodyPreview).length;
  }

  const timings = {
    blocked: -1,
    dns: -1,
    connect: -1,
    ssl: -1,
    send: 0,
    wait: Math.max(durMs - 1, 0),
    receive: 1
  };

  return {
    startedDateTime: started.toISOString(),
    time: durMs,
    request: {
      method: String(src.method || 'GET').toUpperCase(),
      url,
      httpVersion: 'HTTP/1.1',
      cookies: [],
      headers: headersToArray(src.requestHeaders),
      queryString: [],
      headersSize: -1,
      bodySize: src.requestBodyPreview ? String(src.requestBodyPreview).length : -1,
      ...(src.requestBodyPreview ? { postData: {
        mimeType: (src.requestHeaders && (src.requestHeaders['Content-Type'] || src.requestHeaders['content-type'])) || 'application/octet-stream',
        text: String(src.requestBodyPreview)
      } } : {})
    },
    response: res,
    cache: {},
    timings,
    serverIPAddress: '',
    connection: String(src.requestId || '')
  };
}

/**
 * Build a HAR 1.2 log from Console Radar entries. Only network entries
 * are representable in HAR; console/error entries are attached as
 * `_consoleRadarLogs` on the page so nothing is silently lost.
 */
export function buildHar(entries, meta = {}) {
  const net = entries.filter((e) => isNetwork(e) && (e.url || e.requestId));
  const pairs = pairEntries(entries);
  const harEntries = [];
  for (const pair of pairs.values()) {
    const entry = harEntry(pair, meta.url);
    if (entry) harEntries.push(entry);
  }
  harEntries.sort((a, b) => new Date(a.startedDateTime) - new Date(b.startedDateTime));

  const logEntries = harEntries.map((h, i) => ({
    ...h,
    _resourceType: 'fetch',
    _entryId: String(i)
  }));

  return {
    log: {
      version: HAR_VERSION,
      creator: { name: 'Console Radar', version: meta.version || '1.2.2' },
      browser: { name: 'Chrome', version: '' },
      pages: [{
        startedDateTime: logEntries.length ? logEntries[0].startedDateTime : new Date().toISOString(),
        id: 'page_1',
        title: meta.site || meta.url || '',
        pageTimings: { onContentLoad: -1, onLoad: -1 }
      }],
      entries: logEntries,
      // Console Radar extension: non-network entries preserved verbatim
      ...(entries.some((e) => !isNetwork(e)) ? {
        _consoleRadarLogs: entries.filter((e) => !isNetwork(e)).map((e) => ({
          id: e.id,
          group: groupOf(e),
          ts: e.timestamp,
          level: e.level || e.category,
          preview: String(e.preview || e.message || '').slice(0, 2000),
          url: e.url || e.pageUrl || ''
        }))
      } : {})
    }
  };
}