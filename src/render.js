// Layout and coloring.
//
// neofetch prints the logo, moves the cursor back up with \e[<n>A, then prefixes every
// info line with \e[<n>C to jump right of the logo. That breaks when output is piped,
// captured, or taller than the terminal. peekfetch builds each row as plain text instead:
// logo line, padded to the logo width, then the gap, then the info line.

import { RESET, BOLD, color, padEnd, truncate, visibleWidth } from './ansi.js';

const PLACEHOLDER = /\$\{c(\d)\}/g;

/** Replace ${cN} placeholders with ANSI colors. Colors carry across lines, like neofetch. */
export function colorizeLogo(logo, { useColor = true, bold = true } = {}) {
  const plain = logo.art.map((l) => l.replace(PLACEHOLDER, ''));
  const width = Math.max(0, ...plain.map(visibleWidth));
  if (!useColor) return { lines: plain, width };

  const codes = logo.colors.map((c) => color(c) + (bold ? BOLD : ''));
  let active = codes[0] ?? '';
  const lines = logo.art.map((line) => {
    const start = active;
    const body = line.replace(PLACEHOLDER, (_, n) => {
      active = codes[Number(n) - 1] ?? '';
      return active;
    });
    return `${start}${body}${RESET}`;
  });
  return { lines, width };
}

/**
 * Text colors derived from the logo, following neofetch's set_text_colors():
 * title uses the logo's first color, labels its second (or first, if the second is white).
 */
export function textPalette(logoColors = [], overrides = null, useColor = true) {
  if (!useColor) return { title: '', at: '', separator: '', label: '', colon: '', info: '' };
  const [c1 = 4, c2 = 7] = logoColors;
  const isFg = (c) => c === 7 || c === '7' || c === 'fg';
  const isGrey = (c) => c === 8 || c === '8';
  // Same order of rules as neofetch, so ties resolve identically.
  let title = color(c1);
  let label = color(c2);
  if (isGrey(c1)) title = RESET;
  if (isGrey(c2)) label = RESET;
  if (isFg(c2)) label = color(c1);
  if (isFg(c1)) title = RESET;
  const palette = { title, at: RESET, separator: RESET, label, colon: RESET, info: RESET };
  for (const [k, v] of Object.entries(overrides ?? {})) if (k in palette) palette[k] = color(v);
  return palette;
}

/** Two rows of 8 color swatches: the terminal's 16-color palette. */
export function colorBlocks() {
  const row = (from) =>
    Array.from({ length: 8 }, (_, i) => {
      const n = from + i;
      return (n < 8 ? `\x1b[4${n}m` : `\x1b[48;5;${n}m`) + '   ';
    }).join('') + RESET;
  return [row(0), row(8)];
}

/** Turn detection results into info lines (already colored). */
export function infoLines(results, { config, palette, useColor }) {
  const bold = useColor && config.bold ? BOLD : '';
  const R = useColor ? RESET : '';
  const out = [];
  const title = results.find((r) => r.key === 'title');
  const titleWidth = title?.entries[0] ? visibleWidth(title.entries[0].text) : 20;

  for (const r of results) {
    switch (r.key) {
      case 'title': {
        const data = r.data;
        if (!data) break;
        out.push(`${bold}${palette.title}${data.user}${R}${palette.at}@${R}${bold}${palette.title}${data.host}${R}`);
        break;
      }
      case 'separator':
        out.push(`${palette.separator}${config.underline.repeat(titleWidth)}${R}`);
        break;
      case 'break':
        out.push('');
        break;
      case 'colors':
        if (useColor) out.push(...colorBlocks());
        break;
      default:
        for (const { label, text } of r.entries) {
          const name = config.labels?.[r.key] ?? label;
          out.push(`${bold}${palette.label}${name}${R}${palette.colon}${config.separator}${R} ${palette.info}${text}${R}`);
        }
    }
  }
  // A trailing blank line (e.g. "break" before a hidden "colors") is noise.
  while (out.length && out.at(-1) === '') out.pop();
  return out;
}

/** Put the logo and the info side by side, truncating to the terminal width. */
export function compose(logo, info, { gap = 3, columns = Infinity } = {}) {
  const left = logo?.lines ?? [];
  const width = logo?.width ?? 0;
  const rows = Math.max(left.length, info.length);
  const out = [];
  for (let i = 0; i < rows; i++) {
    let line;
    if (!left.length) line = info[i] ?? '';
    else if (info[i]) line = padEnd(left[i] ?? '', width) + ' '.repeat(gap) + info[i];
    else line = (left[i] ?? '').replace(/ +$/, '');
    out.push(Number.isFinite(columns) ? truncate(line, columns) : line);
  }
  return out.join('\n') + '\n';
}
