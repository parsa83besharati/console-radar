# console-radar

Enterprise console + network monitor for the active tab. Captures `console.*`
output, uncaught JS errors, and sent/received network messages (fetch, XHR,
WebSocket) in a sidebar DevTools panel and toolbar popup with live counts,
lock, snapshots, and multi-format export.

> **Off by default.** Nothing is captured, stored, or badged until you switch
> monitoring **on** for the tab. Optionally trust a site (“Always on for this
> site”) to auto-enable it on future visits. Manage trusted sites in Options.

## Features

- **Console capture** — `log`, `info`, `warn`, `error`, `debug` with argument
  previews, plus `window.onerror` / `unhandledrejection` with stack traces.
- **Network sent & received** — fetch and XHR method/URL/headers/body preview,
  response status, duration, and body preview; WebSocket connects, sends,
  receives, errors, and closes.
- **Failed requests** — page-level failures plus `chrome.webRequest`
  coverage for blocked resources and HTTP 4xx/5xx (non-XHR noise filtered to
  avoid duplicates).
- **Color themes** — Enterprise light (default), Enterprise dark, System,
  High-contrast. Switch live from the header or set a default in Options.
- **Enterprise layout** — navy sidebar navigation with live counts (errors,
  warnings, logs, net sent/received, locked), category-grouped two-line event
  cards, a collapsible sidebar (**«/»**) for maximum stream height, and a
  status-bar footer.
- **Full view (full-height mode)** — **Full view ↗** (popup and panel topbars)
  opens the panel as a normal browser tab monitoring the same tab, so the
  stream gets the whole window height instead of a DevTools pane or the 600px
  popup cap. The DevTools panel itself is as tall as the DevTools pane — drag
  its edge or undock DevTools to grow it.
- **Errors & warnings with detail** — dedicated filter tabs, severity meter,
  per-entry timestamps, color coding, and expandable detail (overview fields,
  stack trace, sent/received payloads, arguments, full JSON) each with a
  **Copy** button. **Group similar** collapses duplicates into `×N` rows.
- **Lock (pin)** — star any row to lock it. Locked entries live in their own
  section, survive **Clear** and page reloads (stored in
  `chrome.storage.local`), and can be filtered with **Locked only**.
- **Reorder** — sort the stream by Newest / Oldest / Severity. Reorder locked
  entries manually with ↑/↓ buttons or **drag-and-drop**; order persists.
- **Pause** — freeze the live stream; incoming events are held with a counter
  and merged on resume.
- **Save (snapshots)** — save the current filtered view under a name (up to 20
  snapshots, 500 entries each). View/restore, download as JSON, or delete from
  the Snapshots drawer.
- **Export with category picker** — JSON, CSV, TXT log, Markdown, a colorful
  standalone **HTML report**, and **PDF via print** (opens a print-optimized
  report tab → Print / Save as PDF). The export menu lets you tick exactly
  which categories (Errors / Warnings / Logs & info / Network) to include;
  exports otherwise respect the current filter/search/sort (and snapshot view).
- **Search+** — plain multi-token search plus **Regex** mode (`/pattern/` or
  the Regex checkbox) across preview, message, URL, stack, and payloads.
- **Ignore rules** — hide noisy entries with case-insensitive regexes. Global
  patterns live on the Options page; per-site patterns are added from the
  panel's **Ignore** drawer or the 🚫 button on any row (pinned rows stay
  visible). Rules apply at view time, so exports/filters respect them without
  losing the raw buffer.
- **Full body viewer + Copy as cURL** — request/response bodies are
  pretty-printed (JSON, up to 10k chars) in the detail drawer, and every
  fetch/XHR row can be copied as a runnable `curl` command with method,
  headers, and body.
- **Multi-tab dashboard** — the sidebar **Tabs** entry (and popup header
  button) lists every monitored tab with URL, title, active state, and
  error/warning/log counts; click a row to switch the view to that tab.
- **Network waterfall** — the ⏱ toggle renders fetch/XHR requests as
  start-to-end timeline bars with a shared, labelled time axis and
  fixed columns (request / method / status / size / time), so bars are
  comparable down the page. Sent and received halves are paired per
  request; websocket frames are excluded.
- **Search scope** — narrow the query to **Any field / URL only /
  Message·body / Status·method** instead of matching everything at once.
- **Text view** — a compact one-line-per-entry stream (no cards, no
  grouping) for scanning large buffers fast. Still click-to-expand.
- **HAR 1.2 export** — export the current selection as a standard
  `.har` file (sent/received paired, with headers, bodies, timings and
  sizes). Opens in Chrome DevTools, Charles, Proxyman, etc. Non-network
  entries ride along under `_consoleRadarLogs`.
- **Live badge** — extension icon shows errors + warnings for the active tab.
- **Per-tab memory buffer** — logs reset on navigation, trimmed to a
  configurable max size (Options page, default 1000, cap 10000), mirrored to
  `chrome.storage.session` so worker restarts don't lose data.
- **Smooth live updates** — the stream is reconciled by key rather than
  rebuilt, so an idle console doesn't churn the DOM every few seconds;
  expanded rows, scroll position, hover and text selection all survive.
- **Edge cases** — reloads, tab closes, multiple tabs, iframes (tagged + top
  frame filter), SPA soft-navigations, circular payloads, CSP-safe injection,
  hooks that never throw into the page.

## Installation (load unpacked in Chrome / Edge)

1. Clone or download this folder.
2. Open `chrome://extensions` (or `edge://extensions`).
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the `console-radar` folder
   (the one containing `manifest.json`).
5. Visit any webpage, then:
   - click the **Console Radar** toolbar icon for the compact popup, or
   - open DevTools (`F12`) → **Console Radar** tab for the full panel.

No build step or dependencies required — vanilla HTML/CSS/JS only.

### Incognito

Chrome hides extension icons in incognito until you allow access: open
`chrome://extensions` → **Console Radar** → toggle **“Allow in Incognito”**.
The Options page shows the current access status, and the popup/panel show a
guidance banner if monitoring is blocked in an incognito tab.

## Usage guide

- **Enable first**: the popup/panel opens in the OFF state. Flip the
  **Off/On switch** (optionally tick “Always on for this site”), then
  **Reload** the page to capture events from page start. Events missed while
  off are never collected — by design.
- **Search**: plain tokens or `/regex/` with the Regex toggle.
- **Ignore noise**: click 🚫 on a row (asks for a pattern), or open the
  sidebar **Ignore** drawer; manage global patterns on the Options page.
- **Network**: click a fetch/XHR row → pretty-printed bodies + **Copy as cURL**;
  press **⏱** to switch the stream to the waterfall timeline.
- **Other tabs**: sidebar **Tabs** (popup: header button) shows all monitored
  tabs with live counts — click one to jump to its stream.
- **Sort**: Newest first (live-friendly), Oldest first, Severity first.
- **Rows**: click to expand detail; ☆ locks, ★ unlocks; ⧉ copies the preview.
- **Locked section**: drag rows to reorder, ↑/↓ for precise moves, Unlock all
  to clear. Locked-only checkbox isolates them in the stream too.
- **Pause**: freezes the stream and counts held events; Resume merges them.
- **Snapshots**: open the drawer, name the view, Save current view; View loads
  it back (banner + Back to live), JSON downloads it, Delete removes it.
- **Export**: click **Export ▾**, tick the categories you need (Errors,
  Warnings, Logs & info, Network), pick JSON / CSV / TXT / MD / HTML report /
  PDF. PDF opens a colorful report tab — hit **Print / Save as PDF**.
- **Sidebar** (DevTools panel): **«/»** in the topbar collapses it to give the
  stream full width; the choice is remembered.
- **Full view**: click **Full view ↗** for the full-height tab version —
  same monitoring, whole browser-window height.
- **Theme**: header dropdown; Options page sets the default.
- **Settings**: Options page also sets per-tab max buffer and can wipe locked
  entries + snapshots.

> Screenshots (placeholders — replace with your own captures):
>
> - `docs/screenshot-popup.png` — compact popup with counts and filters
> - `docs/screenshot-panel.png` — full DevTools panel with expanded row
> - `docs/screenshot-themes.png` — System / Light / Dark / High-contrast themes
> - `docs/screenshot-snapshots.png` — snapshots drawer + export menu

## Architecture overview

```text
console-radar/
├── manifest.json            MV3 manifest (paths point into src/ and assets/)
├── assets/
│   ├── styles/              design system, loaded in cascade order
│   │   ├── tokens.css       themes (light/dark/contrast/system) + scales
│   │   ├── base.css         reset + primitives (buttons, inputs, chips, switch)
│   │   ├── layout.css       app shell, topbar, sidebar, main, footer
│   │   └── components.css   rows, groups, detail, drawers, waterfall, dashboard
│   └── img/                 screenshots / artwork
├── icons/                   extension icons
├── src/
│   ├── background/          service worker (MV3 module)
│   ├── content/             injected.js (MAIN world) + content.js (bridge)
│   ├── devtools/            DevTools page bootstrap
│   ├── panel/               full DevTools panel
│   ├── popup/               compact toolbar popup
│   ├── options/             settings page
│   ├── report/              printable HTML/PDF report
│   └── shared/              pure helpers imported by panel/popup/options/background
└── tests/                   headless-Chrome harness (PowerShell, no node needed)
```

```text
page (MAIN world)          isolated world           background (SW)          UI
┌────────────────┐        ┌────────────┐        ┌──────────────────┐     ┌────────────┐
│ injected.js    │ postMessage │ content.js │ sendMessage │ background.js    │ msg │ popup / panel │
│ hooks console, │ ──────────▶ │ bridge +   │ ──────────▶ │ per-tab buffers, │ ───▶ │ themes/pins/  │
│ fetch/XHR/WS,  │             │ <script>   │             │ badge, webRequest│     │ snaps/export  │
│ errors         │             │ injector   │             │ session mirror   │     │               │
└────────────────┘        └────────────┘        └──────────────────┘     └────────────┘
```

- **`src/content/injected.js`** — MAIN-world hooks; safe serialization (circular/DOM/
  binary aware, depth + length capped); emits `network-sent` then
  `network-received`/`network-error` pairs linked by `requestId`.
- **`src/content/content.js`** — isolated bridge; injects `injected.js` via `<script>`
  (CSP-friendly, works in iframes), relays `window.postMessage` to the
  service worker, sends init events for buffer resets and SPA detection.
- **`src/background/background.js`** — service worker store (`Map<tabId, entries>` +
  `chrome.storage.session` mirror), badge updates, `webRequest` failure
  coverage, `GET`/`CLEAR`/`SETTINGS`/`DASHBOARD` protocol, tab lifecycle cleanup.
  Pins/snapshots/themes live client-side in `chrome.storage.local/sync`,
  so no protocol change was needed.
- **`src/panel/panel.html/js`** — pro panel: `inspectedWindow.tabId`, live broadcast +
  3s polling fallback, pause queue, grouping, sorting, drag-reorder pins,
  snapshots drawer, export menu with category picker (JSON / CSV / TXT /
  Markdown / colorful HTML / PDF print).
- **`src/popup/popup.html/js`** — compact twin: same theme/pin/sort/group/export core
  sized for the toolbar popup.
- **`assets/styles/`** — design system: theme tokens in `tokens.css`, primitives in
  `base.css`, app shell in `layout.css`, feature components in `components.css`.
- **`src/report/report.html/js`** — colorful, print-optimized report page; popup/panel
  hand off data via `chrome.storage.session`, PDF export = open tab →
  **Print / Save as PDF**. Also exports `buildDocument()` for the
  downloadable HTML export.
- **`src/options/options.html/js`** — buffer size, default theme, global ignore
  rules, wipe pins/snapshots.
- **`src/shared/`** — pure helpers (no DOM/state) shared across pages: storage
  keys and page paths, entry formatting, ignore-rule regexes, cURL building,
  clipboard/alerts, export payloads.
- **`tests/`** — headless-Chrome regression harness (`tests/run.ps1`, also
  `npm test`): builds a temp page per case with a mock `chrome` API, then
  asserts rendering, filtering, export, and message-protocol behaviour.

Permissions (`scripting`, `webRequest`, `storage`, `tabs`, `activeTab`,
`<all_urls>`) are the minimum needed for injection, failure capture,
settings, badge/tab targeting, and host coverage.

## Contributing

1. Fork and create a feature branch.
2. Keep changes vanilla (no new dependencies without discussion).
3. Run `npm run lint` (syntax check) and manually load the extension to
   verify popup + panel on an HTTP page with console output and fetch/XHR/WS.
4. Open a pull request describing behavior and edge cases covered.

## License

Apache-2.0 — see [LICENSE](LICENSE).
