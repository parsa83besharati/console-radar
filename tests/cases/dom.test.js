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

const d = document.createElement('pre');
d.id = 'testout';
d.textContent = out.join(' | ');
document.body.appendChild(d);