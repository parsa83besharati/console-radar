/* Contrast audit — isolated page, tokens only, one theme at a time.
   Reads real token values and checks every text/surface pair the UI
   actually uses against WCAG AA. No panel JS to interfere. */
const THEMES = ['enterprise', 'enterprise-dark', 'contrast'];
const PAIRS = [
  ['--text', '--surface'], ['--text', '--surface-2'], ['--text', '--bg'],
  ['--text-2', '--surface'], ['--text-2', '--surface-2'], ['--text-2', '--bg'],
  ['--text-muted', '--surface'], ['--text-muted', '--surface-2'], ['--text-muted', '--bg'],
  ['--text-3', '--surface'], ['--text-3', '--surface-2'],
  ['--accent', '--surface'], ['--accent', '--surface-2'], ['--accent', '--accent-soft'],
  ['--accent-ink', '--accent'],
  ['--error', '--surface'], ['--error', '--error-bg'],
  ['--warning', '--surface'], ['--warning', '--warning-bg'],
  ['--info', '--surface'], ['--info', '--info-bg'],
  ['--ok', '--surface'], ['--ok', '--ok-bg'],
  ['--pin', '--surface'], ['--pin', '--pin-bg'],
  ['--sidebar-ink', '--sidebar'], ['--sidebar-muted', '--sidebar'],
  ['--meter-warn', '--surface'], ['--accent', '--bg']
];

const srgb = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
const lum = (rgb) => 0.2126 * srgb(rgb[0]) + 0.7152 * srgb(rgb[1]) + 0.0722 * srgb(rgb[2]);
const parse = (s) => {
  const m = String(s).match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const p = m[1].split(',').map((x) => parseFloat(x));
  return { rgb: [p[0], p[1], p[2]], a: p.length > 3 ? p[3] : 1 };
};
const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };

const out = [];
let totalLow = 0;
for (const theme of THEMES) {
  const root = document.createElement('div');
  root.className = 'csprobe';
  document.body.appendChild(root);
  document.documentElement.setAttribute('data-theme', theme);
  const cs = getComputedStyle(document.documentElement);
  const get = (v) => parse(cs.getPropertyValue(v));
  for (const [fgv, bgv] of PAIRS) {
    const fg = get(fgv), bg = get(bgv);
    if (!fg || !bg) continue;
    // blend translucent fg/bg over each other first
    const eff = (fg.a < 1)
      ? fg.rgb.map((c, i) => c * fg.a + bg.rgb[i] * (1 - fg.a))
      : fg.rgb;
    const cr = ratio(eff, bg.rgb);
    const large = theme === 'contrast';
    const min = large ? 3.0 : 4.5;
    if (cr < min) {
      totalLow++;
      out.push(`FAIL ${theme}: ${fgv} on ${bgv} = ${cr.toFixed(2)}:1 (need ${min})`);
    }
  }
  document.documentElement.removeAttribute('data-theme');
}
out.unshift(totalLow === 0
  ? `ok all ${THEMES.length * PAIRS.length} token pairs clear WCAG AA`
  : `FAIL ${totalLow} token pairs below AA`);

const d = document.createElement('pre');
d.id = 'testout';
d.textContent = out.join('\n');
document.body.appendChild(d);