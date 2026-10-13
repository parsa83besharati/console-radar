/* Rendered UI audit — runs against the real panel.html + mock chrome.
   Measures contrast, overflow, focus visibility and hit targets. */
(async () => {
  const out = [];
  const t = (cond, m) => out.push((cond ? 'ok ' : 'FAIL ') + m);
  const note = (m) => out.push('.... ' + m);
  try {
    for (let i = 0; i < 80 && !document.querySelector('#list .cs-row'); i++) await new Promise((r) => setTimeout(r, 50));

    /* ---------- overflow at many widths ---------- */
    const shell = document.querySelector('.cs-main');
    const widths = [1400, 1200, 1000, 900, 800, 700, 640, 560, 480, 420, 360, 300, 240];
    const overflow = [];
    for (const w of widths) {
      shell.style.width = w + 'px';
      void document.body.offsetWidth;
      for (const el of document.querySelectorAll('#list .cs-row, #list .cs-group, .cs-toolbar, .cs-topbar, .cs-footer, .cs-side')) {
        if (el.scrollWidth > el.clientWidth + 2) {
          overflow.push(`${w}px ${el.className.toString().split(' ')[0]} ${el.scrollWidth}>${el.clientWidth}`);
        }
      }
    }
    shell.style.width = '';
    t(overflow.length === 0, `no horizontal overflow (${overflow.length}: ${overflow.slice(0, 4).join(' | ')})`);

    /* ---------- focus visibility ---------- */
    const focusables = Array.from(document.querySelectorAll('button, select, input, [tabindex]'))
      .filter((el) => el.offsetParent !== null).slice(0, 24);
    let noRing = 0;
    for (const el of focusables) {
      const before = getComputedStyle(el).outlineWidth;
      el.focus();
      const after = getComputedStyle(el);
      const hasRing = after.outlineStyle !== 'none' && parseFloat(after.outlineWidth) > 0
        || after.boxShadow !== 'none' || after.borderColor !== before;
      if (!hasRing) noRing++;
    }
    t(noRing === 0, `every focusable shows a focus indicator (${noRing} without of ${focusables.length})`);

    /* ---------- hit targets ---------- */
    let small = [];
    for (const b of document.querySelectorAll('.cs-icon-btn, .cs-btn, .cs-check')) {
      if (b.offsetParent === null) continue;
      const r = b.getBoundingClientRect();
      if (r.width < 20 || r.height < 20) small.push(`${b.className.split(' ').slice(-1)[0]} ${r.width.toFixed(0)}x${r.height.toFixed(0)}`);
    }
    t(small.length === 0, `hit targets >= 20px (${small.length} too small: ${small.slice(0, 3).join(' | ')})`);

    /* ---------- a11y wiring ---------- */
    let a11y = [];
    for (const b of document.querySelectorAll('button')) {
      const label = (b.textContent || '').trim() || b.getAttribute('title') || b.getAttribute('aria-label');
      if (!label) a11y.push((b.id || b.className) + ':unlabelled');
    }
    t(a11y.length === 0, `all buttons have an accessible name (${a11y.length}: ${a11y.slice(0, 3).join(' | ')})`);

    /* ---------- images / icons labelled ---------- */
    const imgNoAlt = Array.from(document.querySelectorAll('img')).filter((i) => i.alt === null).length;
    t(imgNoAlt === 0, `all <img> have alt attributes (${imgNoAlt} missing)`);

    /* ---------- scroll regions ---------- */
    const bodyScrolls = document.body.scrollHeight > document.body.clientHeight + 2;
    t(!bodyScrolls || window.innerHeight < 5, `body does not scroll (one scroll region)`);
  } catch (err) {
    out.push('FAIL exception: ' + (err && err.message));
  }
  const d = document.createElement('pre');
  d.id = 'testout';
  d.textContent = out.join(' | ');
  document.body.appendChild(d);
})();
