#!/usr/bin/env node
// Extracts the ASCII logos from neofetch's bash source into src/logos/logos.json.
//
// neofetch keeps every logo inside one giant `case` statement in
// get_distro_ascii(). Each branch looks like:
//
//         "Arch"*)
//             set_colors 6 6 7 1
//             read -rd '' ascii_data <<'EOF'
// ${c1}                   -`
// ...
// EOF
//         ;;
//
// The branch label is a bash glob (case-insensitive, because neofetch sets
// `shopt -s nocasematch`). We turn each label into an anchored regex, keep
// the colors from `set_colors`, and keep the art with its ${cN} placeholders.
//
// Usage: node scripts/extract-neofetch-logos.mjs /path/to/neofetch [out.json]

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const [, , src, outArg] = process.argv;
if (!src) {
  console.error('usage: extract-neofetch-logos.mjs <path-to-neofetch> [out.json]');
  process.exit(1);
}
const out = outArg ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'logos', 'logos.json');

const lines = readFileSync(src, 'utf8').split('\n');
const start = lines.findIndex((l) => l.startsWith('get_distro_ascii() {'));
const end = lines.findIndex((l, i) => i > start && l === '}');
if (start < 0 || end < 0) throw new Error('get_distro_ascii() not found. Is this the neofetch script?');

// FreeBSD's colors live in a nested case; the first set_colors there is HardenedBSD's.
const COLOR_OVERRIDES = { FreeBSD: ['1', '7', '3'] };
// Display names are taken from a label's first alternative; a few need a nicer one.
const NAME_OVERRIDES = { '[Windows 10]': 'Windows 10' };

// Split a case label on top-level `|`, respecting double quotes.
function splitAlternatives(label) {
  const parts = [];
  let cur = '';
  let quoted = false;
  for (const ch of label) {
    if (ch === '"') quoted = !quoted;
    if (ch === '|' && !quoted) {
      parts.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

// Bash glob -> regex source. Quoted text is literal, * and ? are wildcards.
function globToRegex(glob) {
  let re = '';
  let quoted = false;
  for (const ch of glob) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === '*') re += '.*';
    else if (!quoted && ch === '?') re += '.';
    else re += escapeRe(ch);
  }
  return `^${re}$`;
}

const displayName = (glob) => glob.replace(/["*?]/g, '').trim();

// neofetch prints the art with printf '%b', so `\\` in the source is one backslash.
const unescapeArt = (line) => line.replace(/\\\\/g, '\\');

const logos = [];
let entry = null;
let inArt = false;
// neofetch's indentation is inconsistent (4, 7, 8 or 16 spaces), so a line is a
// case label when it follows `case ... in` or `;;`, not when it sits at a given column.
let expectLabel = false;

for (let i = start + 1; i < end; i++) {
  let line = lines[i];

  if (inArt) {
    if (line === 'EOF') {
      inArt = false;
      continue;
    }
    entry.art.push(unescapeArt(line));
    continue;
  }

  // Labels can continue over several lines with a trailing backslash (the Windows 10 one does).
  // Only join outside heredocs: art lines may legitimately end in a backslash.
  while (line.trimEnd().endsWith('\\') && i + 1 < end) line = line.trimEnd().slice(0, -1) + lines[++i].trim();
  const trimmed = line.trim();

  if (!trimmed || trimmed.startsWith('#')) continue;
  const wasExpectingLabel = expectLabel;
  expectLabel = trimmed === ';;' || (trimmed.startsWith('case ') && trimmed.endsWith(' in'));

  const label = wasExpectingLabel ? /^(\S.*)\)$/.exec(trimmed) : null;
  if (label) {
    const alts = splitAlternatives(label[1]);
    if (alts.length === 1 && alts[0] === '*') {
      entry = null; // generic fallback branch, handled in code
      continue;
    }
    const name = displayName(alts[0]);
    entry = {
      name: NAME_OVERRIDES[name] ?? name,
      patterns: alts.map(globToRegex),
      colors: null,
      art: [],
      done: false,
    };
    continue;
  }

  if (!entry || entry.done) continue;

  const colors = /^\s+set_colors\s+(.+)$/.exec(line);
  if (colors && !entry.colors) {
    entry.colors = colors[1].trim().split(/\s+/);
    continue;
  }

  if (line.includes("read -rd '' ascii_data <<'EOF'")) {
    inArt = true;
    entry.done = true;
    logos.push(entry);
  }
}

// The generic fallback branch repeats a few logos (Linux, GNU, IRIX...). First match wins, so drop repeats.
const seen = new Set();
const unique = logos.filter((l) => {
  const key = l.patterns.join('|');
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
});

const normalized = unique.map(({ name, patterns, colors, art }) => {
  // Drop trailing empty lines that some heredocs carry.
  while (art.length && !art.at(-1).replace(/\$\{c\d\}/g, '').trim()) art.pop();
  return {
    name,
    patterns,
    colors: (COLOR_OVERRIDES[name] ?? colors ?? ['7']).map((c) => (/^\d+$/.test(c) ? Number(c) : c)),
    art,
  };
});

writeFileSync(out, JSON.stringify(normalized) + '\n');
console.log(`extracted ${normalized.length} logos -> ${out}`);
