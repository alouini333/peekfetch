import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compose, infoLines, textPalette } from '../src/render.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { stripAnsi, visibleWidth, color, RESET } from '../src/ansi.js';

const results = [
  { key: 'title', entries: [{ label: null, text: 'me@box' }], data: { user: 'me', host: 'box' } },
  { key: 'separator', entries: [], data: null },
  { key: 'os', entries: [{ label: 'OS', text: 'TestOS 1.0' }], data: null },
  { key: 'disk', entries: [{ label: 'Disk (/)', text: '1 / 2' }, { label: 'Disk (/home)', text: '3 / 4' }], data: null },
  { key: 'break', entries: [], data: null },
  { key: 'colors', entries: [], data: null },
];

test('info lines: title, underline, labels, layout entries', () => {
  const lines = infoLines(results, { config: DEFAULT_CONFIG, palette: textPalette([], null, false), useColor: false });
  assert.deepEqual(lines, ['me@box', '------', 'OS: TestOS 1.0', 'Disk (/): 1 / 2', 'Disk (/home): 3 / 4']);
  assert.ok(!lines.join('').includes('\x1b'), 'no escape codes without color');
});

test('info lines: custom labels and separator', () => {
  const config = { ...DEFAULT_CONFIG, labels: { os: 'System' }, separator: ' ->' };
  const lines = infoLines(results.slice(2, 3), { config, palette: textPalette([], null, false), useColor: false });
  assert.deepEqual(lines, ['System -> TestOS 1.0']);
});

test('info lines: color blocks only with color', () => {
  const lines = infoLines(results, { config: DEFAULT_CONFIG, palette: textPalette([2, 3]), useColor: true });
  assert.equal(lines.length, 8, '5 text lines + blank + 2 color rows');
  assert.equal(visibleWidth(lines.at(-1)), 24);
});

test('compose: info column starts right after logo + gap', () => {
  const logo = { lines: ['/\\', '\\/', '||', '||'], width: 2 };
  const out = compose(logo, ['a: 1', 'b: 2'], { gap: 3 }).split('\n');
  assert.deepEqual(out, ['/\\   a: 1', '\\/   b: 2', '||', '||', '']);
});

test('compose: info taller than logo pads the logo column', () => {
  const out = compose({ lines: ['XX'], width: 2 }, ['a', 'b'], { gap: 1 }).split('\n');
  assert.deepEqual(out, ['XX a', '   b', '']);
});

test('compose: no logo, and truncation to terminal width', () => {
  assert.equal(compose(null, ['a', 'b']), 'a\nb\n');
  const out = compose({ lines: ['LOGO'], width: 4 }, ['a very long line of info'], { gap: 2, columns: 12 });
  assert.equal(stripAnsi(out.trimEnd()), 'LOGO  a ver…');
  assert.ok(out.split('\n').every((l) => visibleWidth(l) <= 12));
});

test('palette follows neofetch set_text_colors', () => {
  const mac = textPalette([2, 3, 1, 1, 5, 4]);
  assert.equal(mac.title, color(2));
  assert.equal(mac.label, color(3));
  // Second color white -> labels use the first color.
  assert.equal(textPalette([4, 7]).label, color(4));
  // Tux: fg/grey -> plain text.
  const tux = textPalette(['fg', 8, 3]);
  assert.equal(tux.title, RESET);
  assert.equal(tux.label, RESET);
  // Overrides win.
  assert.equal(textPalette([2, 3], { label: 5 }).label, color(5));
});
