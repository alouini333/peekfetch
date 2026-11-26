// Pure formatting helpers. No I/O here, so everything is unit-testable.

import { RESET, DIM } from './ansi.js';

/** "3 days, 8 hours, 21 mins". Same rules as neofetch: singulars, zero fields hidden. */
export function formatUptime(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const parts = [
    [Math.floor(s / 86400), 'day'],
    [Math.floor((s / 3600) % 24), 'hour'],
    [Math.floor((s / 60) % 60), 'min'],
  ]
    .filter(([n]) => n > 0)
    .map(([n, unit]) => `${n} ${unit}${n === 1 ? '' : 's'}`);
  return parts.length ? parts.join(', ') : `${s} secs`;
}

const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];

/** 1024-based, two decimals: "20.04 GiB". */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '?';
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  return `${i === 0 ? v : v.toFixed(2)} ${UNITS[i]}`;
}

export const percent = (used, total) => (total > 0 ? Math.round((used / total) * 100) : 0);

/** Green below 50 %, yellow below 80 %, red above. */
export function levelColor(pct) {
  if (pct < 50) return '\x1b[32m';
  if (pct < 80) return '\x1b[33m';
  return '\x1b[31m';
}

/** Color `text` by a 0-100 usage level (higher = worse). */
export function colorByLevel(text, level, useColor) {
  return useColor ? `${levelColor(level)}${text}${RESET}` : text;
}

export const colorPercent = (pct, useColor) => colorByLevel(`${pct}%`, pct, useColor);

/** "used / total (pct%)" with an optional usage bar. */
export function formatUsage(used, total, { useColor = false, bars = false, barWidth = 12 } = {}) {
  const pct = percent(used, total);
  const text = `${formatBytes(used)} / ${formatBytes(total)} (${colorPercent(pct, useColor)})`;
  return bars ? `${bar(pct, barWidth, useColor)} ${text}` : text;
}

export function bar(pct, width = 12, useColor = false) {
  const filled = Math.round((Math.min(100, Math.max(0, pct)) / 100) * width);
  const on = '█'.repeat(filled);
  const off = '░'.repeat(width - filled);
  return useColor ? `${levelColor(pct)}${on}${RESET}${DIM}${off}${RESET}` : `[${'#'.repeat(filled)}${'-'.repeat(width - filled)}]`;
}

/** Strip marketing noise from CPU names, like neofetch's cpu cleanup. */
export function cleanCpuName(name) {
  return String(name)
    .replace(/\((R|TM|tm|r)\)|®|™/g, '')
    .replace(/\bCPU\b/g, '')
    .replace(/\s+@\s*[\d.]+\s*[GM]Hz/i, '')
    .replace(/\b(Processor|processor)\b/g, '')
    .replace(/\b(Dual|Quad|Six|Eight|Twelve|Sixteen|\d+)-Core\b/gi, '')
    .replace(/\bwith Radeon.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "NVIDIA Corporation GA104 [GeForce RTX 3070]" -> "NVIDIA GeForce RTX 3070". */
export function cleanGpuName(vendor, device) {
  const v = String(vendor ?? '')
    .replace(/Advanced Micro Devices, Inc\.\s*\[AMD\/ATI\]|Advanced Micro Devices.*|AMD\/ATI/i, 'AMD')
    .replace(/NVIDIA Corporation/i, 'NVIDIA')
    .replace(/Intel Corporation/i, 'Intel')
    .replace(/\s*(Corporation|Inc\.|Co\., Ltd\.?)\s*/g, ' ')
    .trim();
  let d = String(device ?? '').trim();
  const bracket = /\[([^\]]+)\]/.exec(d);
  if (bracket) d = bracket[1];
  d = d.replace(/\(rev [0-9a-f]+\)/i, '').trim();
  if (!v) return d;
  if (d.toLowerCase().startsWith(v.toLowerCase())) return d;
  return `${v} ${d}`.trim();
}

export function formatMHz(mhz) {
  if (!mhz || mhz <= 0) return '';
  return mhz >= 1000 ? `${(mhz / 1000).toFixed(2)} GHz` : `${mhz} MHz`;
}
