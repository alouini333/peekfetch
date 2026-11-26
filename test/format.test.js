import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatUptime, formatBytes, percent, cleanCpuName, cleanGpuName, formatMHz, formatUsage, bar } from '../src/format.js';
import { stripAnsi, visibleWidth, truncate, padEnd, color, RESET } from '../src/ansi.js';

test('uptime follows neofetch: singular units, zero fields hidden', () => {
  assert.equal(formatUptime(0), '0 secs');
  assert.equal(formatUptime(59), '59 secs');
  assert.equal(formatUptime(60), '1 min');
  assert.equal(formatUptime(3600), '1 hour');
  assert.equal(formatUptime(3660), '1 hour, 1 min');
  assert.equal(formatUptime(86400 + 3600 + 60), '1 day, 1 hour, 1 min');
  assert.equal(formatUptime(3 * 86400 + 8 * 3600 + 21 * 60 + 5), '3 days, 8 hours, 21 mins');
  assert.equal(formatUptime(2 * 86400), '2 days');
});

test('bytes are 1024-based with two decimals', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1536), '1.50 KiB');
  assert.equal(formatBytes(24 * 1024 ** 3), '24.00 GiB');
  assert.equal(formatBytes(-1), '?');
  assert.equal(percent(1, 4), 25);
  assert.equal(percent(1, 0), 0);
});

test('usage line and bars, with and without color', () => {
  assert.equal(formatUsage(1024 ** 3, 4 * 1024 ** 3), '1.00 GiB / 4.00 GiB (25%)');
  assert.equal(bar(50, 10, false), '[#####-----]');
  assert.equal(stripAnsi(bar(80, 5, true)), '████░');
  assert.match(formatUsage(3, 4, { useColor: true }), /\x1b\[33m75%/);
});

test('CPU names lose trademark noise', () => {
  assert.equal(cleanCpuName('Intel(R) Core(TM) i7-8550U CPU @ 1.80GHz'), 'Intel Core i7-8550U');
  assert.equal(cleanCpuName('AMD Ryzen 7 5800X 8-Core Processor'), 'AMD Ryzen 7 5800X');
  assert.equal(cleanCpuName('AMD Ryzen 7 7840U w/ Radeon 780M Graphics'), 'AMD Ryzen 7 7840U w/ Radeon 780M Graphics');
  assert.equal(cleanCpuName('Apple M2'), 'Apple M2');
  assert.equal(formatMHz(3500), '3.50 GHz');
  assert.equal(formatMHz(800), '800 MHz');
});

test('GPU names: vendor + bracketed model', () => {
  assert.equal(cleanGpuName('NVIDIA Corporation', 'GA104 [GeForce RTX 3070]'), 'NVIDIA GeForce RTX 3070');
  assert.equal(cleanGpuName('Advanced Micro Devices, Inc. [AMD/ATI]', 'Navi 21 [Radeon RX 6800/6800 XT / 6900 XT] (rev c1)'), 'AMD Radeon RX 6800/6800 XT / 6900 XT');
  assert.equal(cleanGpuName('Intel Corporation', 'Alder Lake-P GT2 [Iris Xe Graphics]'), 'Intel Iris Xe Graphics');
  assert.equal(cleanGpuName('', 'Mystery GPU'), 'Mystery GPU');
});

test('ANSI-aware width, padding and truncation', () => {
  const s = `\x1b[31mhello${RESET}`;
  assert.equal(stripAnsi(s), 'hello');
  assert.equal(visibleWidth(s), 5);
  assert.equal(visibleWidth('日本'), 4, 'CJK is double width');
  assert.equal(visibleWidth(padEnd(s, 8)), 8);
  const t = truncate(`\x1b[32mabcdefghij${RESET}`, 5);
  assert.equal(stripAnsi(t), 'abcd…');
  assert.ok(t.startsWith('\x1b[32m'), 'escape codes survive truncation');
  assert.equal(truncate('abcdef', 3), 'ab…', 'plain text gets no reset code');
  assert.equal(truncate('abc', 10), 'abc');
});

test('neofetch color codes', () => {
  assert.equal(color(1), '\x1b[0m\x1b[31m');
  assert.equal(color(7), RESET, '7 means default foreground');
  assert.equal(color('fg'), RESET);
  assert.equal(color(208), '\x1b[38;5;208m');
  assert.equal(color('#ff8800'), '\x1b[38;2;255;136;0m');
  assert.equal(color('nonsense'), '');
  assert.equal(color(300), '');
});
