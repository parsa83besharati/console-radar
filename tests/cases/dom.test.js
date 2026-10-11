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

// 8. Row card must contain every cell at every width � no collision,
    // nothing clipped, nothing hidden. The card grows taller instead.
const probeWidths = [1200, 900, 760, 700, 620, 560, 460, 400, 340, 300, 240, 180];
const clash = [];
const clipped = [];
const hidden = [];
let grewTaller = false;
const place = (w) => {
  shell.style.width = w + 'px';
  flush();
  return row.querySelector('.cs-row-grid').getBoundingClientRect();
};
const wideBox = place(1200);
for (const w of probeWidths) {
  const rowBox = place(w);
  if (rowBox.height > wideBox.height + 1) grewTaller = true;
  const named = {
    badge: row.querySelector('.cs-cell-badge'),
    msg: row.querySelector('.cs-cell-msg'),
    count: row.querySelector('.cs-cell-count'),
    time: row.querySelector('.cs-cell-time'),
    act: row.querySelector('.cs-cell-act'),
    chev: row.querySelector('.cs-cell-chevron')
  };
  const boxes = {};
  for (const k of Object.keys(named)) {
    const el = named[k];
    if (!el) continue;
    if (getComputedStyle(el).display === 'none') { hidden.push(w + 'px:' + k); continue; }
    boxes[k] = el.getBoundingClientRect();
  }
  for (const k of Object.keys(boxes)) {
    const r = boxes[k];
    if (r.width === 0) continue;
    if (r.right > rowBox.right + 1 || r.left < rowBox.left - 1) {
      clipped.push(w + 'px:' + k);
    }
  }
  const keys = Object.keys(boxes);
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      const a = boxes[keys[i]], b = boxes[keys[j]];
      if (a.width === 0 || b.width === 0) continue;
      const sameLine = Math.abs(a.top - b.top) < Math.min(a.height, b.height) * 0.6;
      if (sameLine && a.right > b.left + 0.5 && b.right > a.left + 0.5) {
        clash.push(w + 'px:' + keys[i] + 'x' + keys[j]);
      }
    }
  }
}
shell.style.width = '';
t(clash.length === 0, `no cells overlap at any width (${clash.length}: ${clash.slice(0, 3).join(' ')})`);
t(clipped.length === 0, `no cell spills out of the card (${clipped.length}: ${clipped.slice(0, 3).join(' ')})`);
t(hidden.length === 0, `nothing hidden at any width (${hidden.length}: ${hidden.slice(0, 4).join(' ')})`);
t(grewTaller, 'card grows taller as it narrows instead of colliding');

// every action button must survive at a very narrow width
shell.style.width = '320px';
flush();
const btns = Array.prototype.slice.call(row.querySelectorAll('.cs-icon-btn'));
const shown = btns.filter((b) => {
  const r = b.getBoundingClientRect();
  return getComputedStyle(b).display !== 'none' && r.width > 0 && r.height > 0;
});
t(shown.length === 7, `all 7 action buttons visible at 320px (got ${shown.length}/${btns.length})`);
const actBox = row.querySelector('.cs-cell-act').getBoundingClientRect();
const headBox = row.querySelector('.cs-row-grid').getBoundingClientRect();
t(actBox.right <= headBox.right + 1, 'action cluster stays inside the card at 320px');
shell.style.width = '';
}

probeRowGrid();

// The panel and the full view must look the same at normal pane widths:
// the card stays on one line down to ~600px and only stacks below that.
probeRowGrid();
{
  const probe = document.querySelector('.cs-row-grid');
  if (probe) {
    const shell = document.querySelector('.cs-main');
    for (const w of [800, 640, 600]) {
      shell.style.width = w + 'px';
      void document.body.offsetWidth;
      const msg = probe.querySelector('.cs-cell-msg').getBoundingClientRect();
      const act = probe.querySelector('.cs-cell-act').getBoundingClientRect();
      t(!(act.top > msg.top + 4), 'card is single-line at ' + w + 'px');
    }
    shell.style.width = '';
  } else {
    t(false, 'probe row available for pane-width checks');
  }
}

const d = document.createElement('pre');
d.id = 'testout';
d.textContent = out.join(' | ');
document.body.appendChild(d);
