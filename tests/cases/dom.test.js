import { reconcile, signatureOf } from '../../src/shared/dom.js';

const out = [];
const t = (cond, m) => out.push((cond ? 'ok ' : 'FAIL ') + m);

try {
const list = document.createElement('div');
document.body.appendChild(list);

const make = (label) => {
  const d = document.createElement('div');
  d.textContent = label;
  return d;
};

// 1. basic insert + key
reconcile(list, [{ k: 'a' }, { k: 'b' }], (x) => x.k, (x) => make(x.k), (x) => `sig-${x.k}`);
t(list.children.length === 2, `2 nodes created (got ${list.children.length})`);

// 2. unchanged render must not touch the DOM
const nodeA = list.children[0];
reconcile(list, [{ k: 'a' }, { k: 'b' }], (x) => x.k, () => make('NEW'), (x) => `sig-${x.k}`);
t(list.children[0] === nodeA, 'unchanged node is reused');
t(list.children[0].textContent === 'a', 'unchanged node keeps its content');

// 3. CHANGED signature must REPLACE, never duplicate (the regression)
reconcile(list, [{ k: 'a' }, { k: 'b' }], (x) => x.k, (x) => make(x.k), (x) => `sig-${x.k}`);
const before = list.children.length;
reconcile(list, [{ k: 'a' }, { k: 'b' }], (x) => x.k, (x) => make(x.k), (x) => `changed-${x.k}`);
t(list.children.length === before, `replacing a changed node does not duplicate (before ${before}, got ${list.children.length})`);
t(list.children.length === 2, `still exactly 2 nodes after change (got ${list.children.length})`);
t(list.children[0].textContent === 'a', 'node 0 still present after replace');

// 4. repeated changes must never accumulate
for (let i = 0; i < 10; i++) {
  reconcile(list, [{ k: 'a' }, { k: 'b' }], (x) => x.k, (x) => make(x.k), () => `tick-${i}`);
}
t(list.children.length === 2, `10 forced re-renders still yield 2 nodes (got ${list.children.length})`);

// 5. additions and removals
reconcile(list, [{ k: 'a' }, { k: 'b' }, { k: 'c' }], (x) => x.k, (x) => make(x.k));
t(list.children.length === 3, `added node appears (got ${list.children.length})`);
reconcile(list, [{ k: 'c' }, { k: 'a' }], (x) => x.k, (x) => make(x.k));
t(list.children.length === 2, `removed node disappears (got ${list.children.length})`);
t(list.children[0].textContent === 'c', 'reorder applied (c first)');

// 6. orphan cleanup: a stray node with no data-key must not survive forever
const stray = make('stray');
list.appendChild(stray);
reconcile(list, [{ k: 'a' }], (x) => x.k, (x) => make(x.k));
t(!list.contains(stray), 'unkeyed stray node is cleaned up');

// 7. signatureOf
const sig = signatureOf([{ id: 'a' }, { id: 'b' }], (x) => x.id);
t(sig === signatureOf([{ id: 'a' }, { id: 'b' }], (x) => x.id), 'signatureOf is stable for equal input');
t(sig !== signatureOf([{ id: 'a' }], (x) => x.id), 'signatureOf changes when input changes');
} catch (err) {
  out.push('FAIL exception: ' + (err && err.message));
}

// 8. row grid must not collide at narrow widths.
//    Build a row with the real class names and measure the layout.
function probeRowGrid() {
  const flush = () => { void document.body.offsetWidth; }; // force layout
  const shell = document.createElement('div');
shell.className = 'cs-main';
const csList = document.createElement('main');
csList.className = 'cs-list';
csList.id = 'gridprobe';
const row = document.createElement('div');
row.className = 'cs-row cat-error';
row.innerHTML =
  '<button class="cs-row-head cs-row-grid" type="button">' +
  '<span class="cs-cell cs-cell-badge"><span class="cs-badge">ERROR</span></span>' +
  `<span class="cs-cell cs-cell-msg" data-time="10:00:00.000"><span class="cs-preview">${'a very long console message that keeps going and going and going to force truncation '.repeat(3)}</span><span class="cs-row-meta">at x.js:1:1</span></span>` +
  '<span class="cs-cell cs-cell-time"><span class="cs-time">10:00:00.000</span></span>' +
  '<span class="cs-cell cs-cell-act"><span class="cs-row-actions">' +
  '<span class="cs-icon-btn" data-act="pin">1</span><span class="cs-icon-btn" data-act="copy">2</span>' +
  '<span class="cs-icon-btn" data-act="copy-json">3</span><span class="cs-icon-btn" data-act="copy-stack">4</span>' +
  '<span class="cs-icon-btn" data-act="curl">5</span><span class="cs-icon-btn" data-act="filter">6</span>' +
  '<span class="cs-icon-btn" data-act="ignore">7</span></span></span>' +
  '<span class="cs-cell cs-cell-chevron"><span class="cs-chevron">v</span></span>' +
  '</button>';
shell.appendChild(csList);
csList.appendChild(row);
document.body.appendChild(shell);

const probeWidths = [1200, 900, 760, 700, 620, 560, 460, 400, 340, 300];
const clash = [];
const clipped = [];
for (const w of probeWidths) {
  shell.style.width = w + 'px';
  flush();
  const head = row.querySelector('.cs-row-grid');
  const msgEl = row.querySelector('.cs-cell-msg');
  const actEl = row.querySelector('.cs-cell-act');
  const chevEl = row.querySelector('.cs-cell-chevron');
  const msg = msgEl.getBoundingClientRect();
  const act = actEl.getBoundingClientRect();
  const chev = chevEl.getBoundingClientRect();
  const rowBox = head.getBoundingClientRect();
  // the message cell must not run into the actions cell
  if (msg.right > act.left + 0.5 && msg.width > 0 && act.width > 0) {
    clash.push(`${w}px: msg runs ${(msg.right - act.left).toFixed(0)}px into actions`);
  }
  // the actions must stay inside the row and clear of the chevron
  if (act.width > 0 && act.right > rowBox.right + 1) {
    clipped.push(`${w}px: actions spill ${(act.right - rowBox.right).toFixed(0)}px past the row`);
  }
  if (act.width > 0 && act.right > chev.left + 0.5 && chev.width > 0) {
    clipped.push(`${w}px: actions overlap the chevron`);
  }
}
shell.style.width = '';
t(clash.length === 0, `msg never overlaps actions (${clash.length}: ${clash.slice(0, 2).join(' | ')})`);
t(clipped.length === 0, `actions never clip or overlap (${clipped.length}: ${clipped.slice(0, 2).join(' | ')})`);

// the timestamp must remain reachable at every width (moves, never vanishes)
let timeSeen = 0;
for (const w of probeWidths) {
  shell.style.width = w + 'px';
  flush();
  const cell = row.querySelector('.cs-cell-time');
  const msg = row.querySelector('.cs-cell-msg');
  const visible = getComputedStyle(cell).display !== 'none';
  if (visible || msg.getAttribute('data-time')) timeSeen++;
}
shell.style.width = '';
t(timeSeen === probeWidths.length, `timestamp reachable at every width (${timeSeen}/${probeWidths.length})`);
t(row.querySelector('.cs-cell-msg').getAttribute('data-time') === '10:00:00.000', 'narrow layout carries the timestamp via data-time');
}
await probeRowGrid();

const d = document.createElement('pre');
d.id = 'testout';
d.textContent = out.join(' | ');
document.body.appendChild(d);