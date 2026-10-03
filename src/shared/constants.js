/* console-radar / shared constants — single source of truth for
   storage keys, filter taxonomies, and buffer bounds.
   Imported by panel.js, popup.js, options.js, background.js. */

export const THEMES = ['system', 'enterprise', 'enterprise-dark', 'contrast'];

export const TABS = [
  { id: 'all', label: 'All events' },
  { id: 'errors', label: 'Errors' },
  { id: 'warnings', label: 'Warnings' },
  { id: 'logs', label: 'Logs' },
  { id: 'sent', label: 'Network sent' },
  { id: 'received', label: 'Network received' }
];

export const GROUPS = [
  { id: 'errors', label: 'Errors' },
  { id: 'warnings', label: 'Warnings' },
  { id: 'logs', label: 'Logs & info' },
  { id: 'network', label: 'Network' }
];

/* export category picker: stream filter -> categories to include */
export const FILTER_GROUPS = {
  errors: ['errors'], warnings: ['warnings'], logs: ['logs'],
  sent: ['network'], received: ['network']
};

/* storage keys (sync / local / session contracts — do not rename) */
export const PIN_KEY = 'cs_pinned_v1';
export const SNAP_KEY = 'cs_snapshots_v1';
export const THEME_KEY = 'cs_theme';
export const IGNORE_KEY = 'cs_ignore_v1';
export const SIDE_KEY = 'cs_side_collapsed';
export const TRUSTED_KEY = 'cs_trusted_hosts';

/* buffer bounds (background service worker + options page) */
export const DEFAULT_MAX_BUFFER = 1000;
export const MAX_BUFFER_HARD_CAP = 10000;

/* extension page paths — resolved by chrome.runtime.getURL()
   and chrome.devtools.panels.create(), both relative to the
   package root. Single source of truth for every page jump. */
export const PAGES = {
  popup: 'src/popup/popup.html',
  panel: 'src/panel/panel.html',
  options: 'src/options/options.html',
  report: 'src/report/report.html'
};
