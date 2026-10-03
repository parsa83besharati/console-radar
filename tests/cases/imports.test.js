(async () => {
  const out = [];
  const t = (cond, m) => out.push((cond ? 'ok ' : 'FAIL ') + m);
  try {
    await import('../../injected.js');
    t(true, 'injected.js imports clean');
    await import('../../report.js');
    t(true, 'report.js imports clean');
    t(typeof window.CRReport === 'object' && typeof window.CRReport.buildDocument === 'function', 'window.CRReport.buildDocument exposed');
  } catch (err) {
    out.push('FAIL exception: ' + (err && err.message));
  }
  const d = document.createElement('pre');
  d.id = 'testout';
  d.textContent = out.join(' | ');
  document.body.appendChild(d);
})();
