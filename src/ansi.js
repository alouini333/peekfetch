// Terminal color and width helpers.

export const RESET = '\x1b[0m';
export const BOLD = '\x1b[1m';
export const DIM = '\x1b[2m';

const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;

export const stripAnsi = (s) => String(s).replace(ANSI_RE, '');

/**
 * neofetch-compatible color codes:
 *   0-6      -> standard foreground colors (preceded by a reset, like neofetch)
 *   7 / "fg" -> the terminal's default foreground
 *   8-255    -> 256-color palette
 *   "#rrggbb" -> truecolor (a peekfetch extension)
 */
export function color(c) {
  if (c === undefined || c === null || c === '') return '';
  if (c === 'fg' || c === 7 || c === '7') return RESET;
  if (typeof c === 'string' && /^#?[0-9a-f]{6}$/i.test(c)) {
    const hex = c.replace('#', '');
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
    return `\x1b[38;2;${r};${g};${b}m`;
  }
  const n = Number(c);
  if (!Number.isInteger(n) || n < 0 || n > 255) return '';
  if (n <= 6) return `${RESET}\x1b[3${n}m`;
  return `\x1b[38;5;${n}m`;
}

// Display width of a code point: 0 for control/combining, 2 for wide East Asian and emoji.
function charWidth(cp) {
  if (cp < 32 || (cp >= 0x7f && cp < 0xa0)) return 0;
  if ((cp >= 0x300 && cp <= 0x36f) || cp === 0x200b || cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f)) return 0;
  if (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1f64f) ||
    (cp >= 0x1f900 && cp <= 0x1f9ff) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  ) {
    return 2;
  }
  return 1;
}

export function visibleWidth(s) {
  let w = 0;
  for (const ch of stripAnsi(s)) w += charWidth(ch.codePointAt(0));
  return w;
}

export function padEnd(s, width) {
  const w = visibleWidth(s);
  return w >= width ? s : s + ' '.repeat(width - w);
}

/** Cut a string to `max` visible columns, keeping escape codes intact. */
export function truncate(s, max) {
  if (max <= 0) return '';
  if (visibleWidth(s) <= max) return s;
  let out = '';
  let w = 0;
  let i = 0;
  const str = String(s);
  while (i < str.length) {
    if (str[i] === '\x1b') {
      const m = /^\x1b\[[0-9;?]*[A-Za-z]/.exec(str.slice(i));
      if (m) {
        out += m[0];
        i += m[0].length;
        continue;
      }
    }
    const ch = String.fromCodePoint(str.codePointAt(i));
    const cw = charWidth(ch.codePointAt(0));
    if (w + cw > max - 1) break;
    out += ch;
    w += cw;
    i += ch.length;
  }
  return out + '…' + (str.includes('\x1b') ? RESET : '');
}
