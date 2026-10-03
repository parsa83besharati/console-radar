/* console-radar / shared ignore-rule helpers — pure regex utilities
   plus the storage read. `isIgnored` takes the compiled pattern list
   explicitly so it stays stateless (callers pass state.compiledIgnores). */

import { IGNORE_KEY } from './constants.js';

export function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function compilePatterns(list) {
  const out = [];
  for (const p of Array.isArray(list) ? list : []) {
    const src = String(p || '').trim();
    if (!src) continue;
    try { out.push(new RegExp(src, 'i')); } catch { /* invalid regex: skip */ }
  }
  return out;
}

export function isIgnored(e, compiled) {
  if (!compiled || compiled.length === 0) return false;
  const text = [e.preview, e.message, e.url, e.stack, e.pageUrl]
    .filter(Boolean).map(String).join('\n');
  if (!text) return false;
  return compiled.some((re) => re.test(text));
}

/** Read raw ignore rules ({ global: string[], sites: {host: string[]} }). */
export async function readIgnoreRules() {
  const stored = await chrome.storage.sync.get({ [IGNORE_KEY]: { global: [], sites: {} } });
  const v = stored[IGNORE_KEY] || {};
  return {
    global: Array.isArray(v.global) ? v.global : [],
    sites: v.sites && typeof v.sites === 'object' ? v.sites : {}
  };
}
