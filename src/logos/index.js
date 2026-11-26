// Logo lookup. The data is extracted from neofetch (MIT) by scripts/extract-neofetch-logos.mjs.

import { readFileSync } from 'node:fs';

let logos = null;

function load() {
  if (!logos) {
    const raw = JSON.parse(readFileSync(new URL('./logos.json', import.meta.url), 'utf8'));
    logos = raw.map((l) => ({ ...l, regexes: l.patterns.map((p) => new RegExp(p, 'i')) }));
  }
  return logos;
}

const matchOne = (name) => load().find((l) => l.regexes.some((r) => r.test(name.trim())));

/**
 * Find the first logo matching any of `names` (in priority order), like neofetch's
 * `case $ascii_distro in` with nocasematch. With `small`, `<name>_small` variants win.
 */
export function findLogo(names, { small = false } = {}) {
  const candidates = names.filter(Boolean).map(String);
  if (small) {
    for (const n of candidates) {
      const hit = matchOne(`${n.replace(/\s+/g, '')}_small`);
      if (hit && /_small$/i.test(hit.name)) return hit;
    }
  }
  for (const n of candidates) {
    const hit = matchOne(n);
    if (hit) return hit;
  }
  return matchOne('Linux');
}

export function listLogos() {
  return [...new Set(load().map((l) => l.name))].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
}

/** A logo from a user's text file. ${c1}..${c6} placeholders work as in neofetch. */
export function logoFromText(text, colors = [6, 4, 2, 3, 5, 1]) {
  const art = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n');
  return { name: 'custom', colors, art };
}
