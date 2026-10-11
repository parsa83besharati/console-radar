import { buildHar, pairEntries } from '../../src/shared/har.js';

const out = [];
const t = (cond, m) => out.push((cond ? 'ok ' : 'FAIL ') + m);

const NOW = 1700000000000;
const entries = [
  { id: 's1', kind: 'network-sent', direction: 'sent', requestId: 'r1', method: 'POST', url: 'https://api.example.com/submit', requestHeaders: { 'Content-Type': 'application/json', 'X-Token': 'abc' }, requestBodyPreview: '{"a":1}', timestamp: NOW, pageUrl: 'https://example.com/app', isTopFrame: true },
  { id: 'r1x', kind: 'network-received', direction: 'received', requestId: 'r1', method: 'POST', url: 'https://api.example.com/submit', status: 200, statusText: 'OK', durationMs: 42, sizeBytes: 2048, responseBodyPreview: '{"ok":true}', timestamp: NOW + 42, pageUrl: 'https://example.com/app', isTopFrame: true },
  { id: 'g1', kind: 'console', category: 'log', preview: 'hello', timestamp: NOW, pageUrl: 'https://example.com/app', isTopFrame: true }
];

// pairing
const pairs = pairEntries(entries);
t(pairs.size === 1, `pairs sent+received into 1 request (got ${pairs.size})`);
t(pairs.get('r1').sent && pairs.get('r1').sent.id === 's1', 'sent side captured');
t(pairs.get('r1').recv && pairs.get('r1').recv.id === 'r1x', 'received side captured');

// har structure
const har = buildHar(entries, { site: 'example.com', url: 'https://example.com/app' });
t(har.log.version === '1.2', 'log.version is 1.2');
t(har.log.creator.name === 'Console Radar', 'creator is Console Radar');
t(Array.isArray(har.log.entries) && har.log.entries.length === 1, `one HAR entry per exchange (got ${har.log.entries.length})`);

const e = har.log.entries[0] || {};
t(e.request.method === 'POST', 'request method');
t(e.request.url === 'https://api.example.com/submit', 'request url');
t(e.response.status === 200, 'response status');
t(e.response.bodySize === 2048, `response bodySize from sizeBytes (got ${e.response.bodySize})`);
t(e.time === 42, `total time from durationMs (got ${e.time})`);
t(e.response.content.text === '{"ok":true}', 'response body text included');
t(!!e.request.postData && e.request.postData.text === '{"a":1}', 'request postData included');
t(e.request.headers.some((h) => h.name.toLowerCase() === 'x-token' && h.value === 'abc'), 'request headers converted to array');
t(/^\d{4}-\d{2}-\d{2}T/.test(e.startedDateTime), `startedDateTime is ISO (got ${e.startedDateTime})`);
t(typeof e.timings.wait === 'number', 'timings present');

// non-network entries preserved as an extension
t(Array.isArray(har.log._consoleRadarLogs) && har.log._consoleRadarLogs.length === 1, 'console entries preserved in _consoleRadarLogs');

// page metadata
t(har.log.pages.length === 1 && har.log.pages[0].title === 'example.com', 'page metadata present');

const d = document.createElement('pre');
d.id = 'testout';
d.textContent = out.join(' | ');
document.body.appendChild(d);