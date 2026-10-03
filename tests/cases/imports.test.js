/* Module import smoke test — static imports (dynamic import() of a
   module-with-static-imports hangs under file:// virtual time). */
import '../../src/content/injected.js';
import { buildBody, buildDocument, REPORT_CSS } from '../../src/report/report.js';

const out = [];
const t = (cond, m) => out.push((cond ? 'ok ' : 'FAIL ') + m);

t(true, 'injected.js imports clean');
t(true, 'report.js imports clean');
t(typeof buildDocument === 'function' && typeof buildBody === 'function', 'report exports buildDocument/buildBody');
t(typeof REPORT_CSS === 'string' && REPORT_CSS.length > 100, 'report exports REPORT_CSS');

const d = document.createElement('pre');
d.id = 'testout';
d.textContent = out.join(' | ');
document.body.appendChild(d);
