(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = [];
  const t = (cond, m) => out.push((cond ? 'ok ' : 'FAIL ') + m);
  try {
    let i = 0;
    for (; i < 60; i++) { if (document.querySelector('#list .cs-row')) break; await sleep(200); }
    const rows = () => [...document.querySelectorAll('#list .cs-row')];
    t(rows().length === 4, `stream rows=4 (got ${rows().length})`);
    t(!document.querySelector('#list').textContent.includes('NOISY'), 'ignored entry hidden from stream');

    document.getElementById('wfBtn').click();
    await sleep(60);
    const wf = [...document.querySelectorAll('#list .cs-wf')];
    t(wf.length === 1, `waterfall rows=1 (got ${wf.length})`);
    t(!!(wf[0] && wf[0].querySelector('.cs-wf-bar')), 'waterfall bar rendered');
    t(wf[0] && wf[0].textContent.includes('42 ms'), 'waterfall duration label');

    if (wf[0]) wf[0].querySelector('.cs-wf-head').click();
    await sleep(40);
    const detail = wf[0] ? ((wf[0].querySelector('.cs-detail') || {}).textContent || '') : '';
    t(detail.includes('"a": 1'), 'sent body pretty-printed JSON');
    t(detail.includes('"ok": true'), 'received body pretty-printed JSON');
    const curlBtn = wf[0] && wf[0].querySelector('[data-act="curl"]');
    t(!!curlBtn, 'row cURL action present');
    if (curlBtn) { curlBtn.click(); await sleep(60); }
    const clip = window.__clip || '';
    t(clip.startsWith('curl -X POST'), 'cURL starts with method: ' + JSON.stringify(clip.slice(0, 40)));
    t(clip.includes("'https://api.example.com/submit'"), 'cURL contains url');
    t(clip.includes("-H 'Content-Type: application/json'"), 'cURL header Content-Type');
    t(clip.includes("-H 'X-Token: abc'"), 'cURL header X-Token');
    t(clip.includes(`--data-raw '{"a":1}'`), 'cURL body');

    document.getElementById('navTabs').click();
    await sleep(100);
    t(document.getElementById('dashDrawer').classList.contains('show'), 'dashboard drawer open');
    t(document.getElementById('dashList').querySelectorAll('.cs-dash-row').length === 2, 'dashboard 2 tab rows');
    t(document.getElementById('dashList').textContent.includes('Example App'), 'dashboard row title');
    t(document.getElementById('navTabsN').textContent === '2', 'dashboard sidebar count=2');

    document.getElementById('navIgnore').click();
    await sleep(40);
    t(document.getElementById('ignoreDrawer').classList.contains('show'), 'ignore drawer open');
    t(document.getElementById('ignoreList').textContent.includes('NOISY'), 'global ignore rule listed');
    t(document.getElementById('navIgnoreN').textContent === '1', 'ignore sidebar count=1');

    document.getElementById('wfBtn').click();
    await sleep(60);
    t(rows().length === 4, `stream restored rows=4 (got ${rows().length})`);

    // regression: an expanded row must survive a re-render.
    // pauseBtn calls refresh() -> renderStream(), the same code path
    // the 3s poll interval uses.
    const target = rows()[0];
    const preview = target.querySelector('.cs-preview').textContent;
    target.querySelector('.cs-row-head').click();
    await sleep(40);
    t(target.classList.contains('open'), 'row expands on click');
    document.getElementById('pauseBtn').click();
    await sleep(80);
    const reopened = [...document.querySelectorAll('#list .cs-row')]
      .filter((r) => r.classList.contains('open') && r.querySelector('.cs-preview') && r.querySelector('.cs-preview').textContent === preview);
    t(reopened.length === 1, `expanded row survives re-render (got ${reopened.length} matching open)`);

    // The panel polls and rebuilds from the background every few seconds.
// Whichever path supplies the data, the rendered rows must stay stable:
// same count, no duplicates, no accumulation across many renders.
    const beforeDup = document.querySelectorAll('#list .cs-row').length;
    for (let i = 0; i < 6; i++) { document.getElementById('pauseBtn').click(); await sleep(40); }
    const afterDup = document.querySelectorAll('#list .cs-row').length;
    t(afterDup === beforeDup, `row count stable across 6 re-renders (before ${beforeDup}, got ${afterDup})`);
    const previews = [...document.querySelectorAll('#list .cs-preview')].map((p) => p.textContent);
    t(new Set(previews).size === previews.length, `no duplicate rows (${previews.length} rows, ${new Set(previews).size} unique)`);
    t(document.querySelectorAll('#list .cs-group').length === 3, `group sections not duplicated (got ${document.querySelectorAll('#list .cs-group').length})`);

    // regression: in a narrow pane the time and action columns must not
    // collide. .cs-row clips overflow, so scrollWidth is useless —
    // measure the actual laid-out boxes of the time and action cells.
    const shell = document.querySelector('.cs-main');
    const widths = [1200, 900, 760, 700, 620, 560, 460, 400, 340];
    const collisions = [];
    const overflows = [];
    for (const w of widths) {
      shell.style.width = w + 'px';
      await sleep(30);
      for (const head of document.querySelectorAll('#list .cs-row-grid')) {
        const msg = head.querySelector('.cs-cell-msg');
        const time = head.querySelector('.cs-cell-time');
        const act = head.querySelector('.cs-cell-act');
        if (!msg || !time || !act) continue;
        const m = msg.getBoundingClientRect();
        const a = act.getBoundingClientRect();
        // the message cell must not run into the action cell
        if (m.right > a.left + 0.5 && m.width > 0) {
          collisions.push(`${w}px msg.right=${m.right.toFixed(0)} > act.left=${a.left.toFixed(0)}`);
        }
        // and the whole row must fit its container
        const box = head.getBoundingClientRect();
        const cs = getComputedStyle(head.parentElement);
        const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
        if (a.right > box.right - pad + 1) overflows.push(`${w}px actions clipped by ${(a.right - (box.right - pad)).toFixed(0)}px`);
      }
    }
    shell.style.width = '';
    t(collisions.length === 0, `time/actions never collide (${collisions.length} bad: ${collisions.slice(0, 2).join(' | ')})`);
    t(overflows.length === 0, `action buttons never clipped (${overflows.length} bad: ${overflows.slice(0, 2).join(' | ')})`);
    const before = rows()[0];
    document.getElementById('pauseBtn').click();
    await sleep(80);
    const after = [...document.querySelectorAll('#list .cs-row')]
      .find((r) => r.querySelector('.cs-preview') && r.querySelector('.cs-preview').textContent === preview);
    t(before === after, 'row node is reused across re-render (no rebuild)');
    t(document.querySelectorAll('#list .cs-group').length === 3, `group sections keyed correctly (got ${document.querySelectorAll('#list .cs-group').length})`);

    // scope filter: "api.example.com" must match on URL only
    document.getElementById('scopeSelect').value = 'url';
    document.getElementById('scopeSelect').dispatchEvent(new Event('change'));
    document.getElementById('search').value = 'hello world';
    document.getElementById('search').dispatchEvent(new Event('input'));
    await sleep(80);
    t(document.querySelectorAll('#list .cs-row').length === 0, `url-scope search excludes message-only match (got ${document.querySelectorAll('#list .cs-row').length})`);
    document.getElementById('search').value = 'api.example.com';
    document.getElementById('search').dispatchEvent(new Event('input'));
    await sleep(80);
    t(document.querySelectorAll('#list .cs-row').length === 2, `url-scope search matches sent+received for that URL (got ${document.querySelectorAll('#list .cs-row').length})`);

    // reset search, then text-only view
    document.getElementById('search').value = '';
    document.getElementById('search').dispatchEvent(new Event('input'));
    document.getElementById('scopeSelect').value = 'any';
    document.getElementById('scopeSelect').dispatchEvent(new Event('change'));
    await sleep(80);
    document.getElementById('textBtn').click();
    await sleep(80);
    const tl = document.querySelectorAll('#list .cs-tline');
    t(tl.length === 4, `text-only view shows all 4 (got ${tl.length})`);
    t([...tl].some((l) => l.querySelector('.cs-tline-text').textContent.includes('42ms')), 'text line carries method/status/duration');

    // back-to-panel: openPopup must be attempted BEFORE the tab is torn
    // down, otherwise Chrome drops the user gesture and nothing happens.
    document.getElementById('textBtn').click();
    await sleep(60);
    const order = [];
    const realOpen = chrome.action.openPopup;
    const realGet = chrome.tabs.getCurrent;
    const realRemove = chrome.tabs.remove;
    chrome.action.openPopup = async () => { order.push('openPopup'); };
    chrome.tabs.getCurrent = async () => ({ id: 321 });
    chrome.tabs.remove = async () => { order.push('remove'); };
    document.getElementById('popBtn').click();
    await sleep(80);
    t(order[0] === 'openPopup', `openPopup called before teardown (got ${JSON.stringify(order)})`);
    t(order.indexOf('openPopup') < order.indexOf('remove'), 'teardown happens only after the popup request');
    chrome.action.openPopup = realOpen;
    chrome.tabs.getCurrent = realGet;
    chrome.tabs.remove = realRemove;
  } catch (err) {
    out.push('FAIL exception: ' + (err && err.message));
  }
  const d = document.createElement('pre');
  d.id = 'testout';
  d.textContent = out.join(' | ');
  document.body.appendChild(d);
})();
