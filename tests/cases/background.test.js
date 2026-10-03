(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = [];
  const t = (cond, m) => out.push((cond ? 'ok ' : 'FAIL ') + m);
  try {
    for (let i = 0; i < 30 && !globalThis.__onMessage; i++) await sleep(100);
    const send = (msg, sender) => new Promise((resolve) => { globalThis.__onMessage(msg, sender || {}, resolve); });

    const r1 = await send({ type: 'CONSOLE_SCOPE_SET', tabId: 9, enabled: true, host: 'a.dev' });
    t(r1 && r1.ok && r1.enabled === true, 'SET enables tab');

    await send({ type: 'CONSOLE_SCOPE_EVENT', entry: { kind: 'error', category: 'error', preview: 'kaboom', message: 'kaboom' } }, { tab: { id: 9, url: 'https://a.dev/page' }, frameId: 0 });
    await send({ type: 'CONSOLE_SCOPE_EVENT', entry: { kind: 'console', category: 'log', preview: 'fine' } }, { tab: { id: 9, url: 'https://a.dev/page' }, frameId: 0 });
    await sleep(50);

    const r2 = await send({ type: 'CONSOLE_SCOPE_GET', tabId: 9 });
    t(r2 && r2.ok && r2.entries.length === 2, `GET returns 2 entries (got ${r2 && r2.entries && r2.entries.length})`);

    const r3 = await send({ type: 'CONSOLE_SCOPE_DASHBOARD' });
    t(r3 && r3.ok, 'DASHBOARD responds ok');
    const tabs = (r3 && r3.tabs) || [];
    t(tabs.length === 1, `DASHBOARD lists 1 tab (got ${tabs.length})`);
    const tb = tabs[0] || {};
    t(tb.tabId === 9, 'dashboard tabId=9');
    t(tb.counts && tb.counts.errors === 1 && tb.counts.logs === 1, 'dashboard counts errors=1 logs=1');
    t(tb.enabled === true, 'dashboard enabled flag');
    t(typeof tb.url === 'string' && tb.url.startsWith('https://'), 'dashboard url resolved: ' + tb.url);
  } catch (err) {
    out.push('FAIL exception: ' + (err && err.message));
  }
  const d = document.createElement('pre');
  d.id = 'testout';
  d.textContent = out.join(' | ');
  document.body.appendChild(d);
})();
