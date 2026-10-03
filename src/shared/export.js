/* console-radar / shared export helpers — slim entry payloads for
   reports and the export-category picker sync. */

import { FILTER_GROUPS } from './constants.js';
import { badgeLabel, groupOf, sourceOf } from './format.js';

export function slimEntry(e) {
  return {
    t: e.timestamp,
    label: badgeLabel(e),
    group: groupOf(e),
    msg: String(e.preview || e.message || '').slice(0, 2000),
    url: e.url || '',
    src: sourceOf(e),
    method: e.method || '',
    status: e.status,
    statusText: e.statusText || '',
    dur: e.durationMs,
    top: e.isTopFrame,
    stack: e.stack ? String(e.stack).slice(0, 4000) : ''
  };
}

/** Tick the export-menu category checkboxes to match the active filter. */
export function syncExportCats(filter) {
  const only = FILTER_GROUPS[filter] || null;
  document.querySelectorAll('#exportMenu .exp-cat').forEach((c) => { c.checked = !only || only.includes(c.value); });
}
