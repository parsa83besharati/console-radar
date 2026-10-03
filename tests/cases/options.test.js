(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = [];
  const t = (cond, m) => out.push((cond ? 'ok ' : 'FAIL ') + m);
  try {
    for (let i = 0; i < 30 && !document.getElementById('ignoreGlobal').value; i++) await sleep(100);
    const ta = document.getElementById('ignoreGlobal');
    ta.value = 'foo\nbar [';
    document.getElementById('saveIgnore').click();
    await sleep(80);
    t((document.getElementById('ignoreStatus').textContent || '').includes('Invalid regex'), 'invalid regex rejected');

    ta.value = 'foo\nbar';
    document.getElementById('saveIgnore').click();
    await sleep(80);
    const saved = window.__calls.set.find((o) => o.cs_ignore_v1);
    t(!!saved, 'storage.set called with ignore key');
    t(saved && JSON.stringify(saved.cs_ignore_v1.global) === JSON.stringify(['foo', 'bar']), 'global patterns saved: ' + JSON.stringify(saved && saved.cs_ignore_v1.global));
    t((document.getElementById('ignoreStatus').textContent || '').includes('Saved 2'), 'success status shown');
  } catch (err) {
    out.push('FAIL exception: ' + (err && err.message));
  }
  const d = document.createElement('pre');
  d.id = 'testout';
  d.textContent = out.join(' | ');
  document.body.appendChild(d);
})();
