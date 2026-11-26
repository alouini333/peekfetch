import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_MODULES } from './modules/index.js';
import { stripJsonComments } from './parsers.js';

export const DEFAULT_CONFIG = {
  // Which lines to show, in order. Layout entries: "separator", "break", "colors".
  modules: DEFAULT_MODULES,
  // "auto" (detect), a distro name (see --list-logos), "none", or a path to a text file.
  logo: 'auto',
  // Use the small logo variant when one exists.
  smallLogo: false,
  // Override logo colors, e.g. [4, 6]. Values: 0-255, "fg", or "#rrggbb".
  logoColors: null,
  // Override text colors: { title, at, separator, label, colon, info }. Default: derived from the logo.
  textColors: null,
  // Rename labels, e.g. { "os": "System", "memory": "RAM" }.
  labels: {},
  // Spaces between logo and info.
  gap: 3,
  // Character between label and value.
  separator: ':',
  // Character used for the line under the title.
  underline: '-',
  // Draw usage bars for memory, swap, disk and battery.
  bars: false,
  barWidth: 12,
  // Mount points for the disk module. null = "/" (or the system drive on Windows).
  disks: null,
  // Bold logo and labels, like neofetch.
  bold: true,
  // Per-module time budget in milliseconds. Slow probes are dropped, not waited for.
  // Windows gets more: its probes share one PowerShell call that is slow to start.
  timeout: process.platform === 'win32' ? 6000 : 2500,
};

export function configPath(env = process.env) {
  if (env.PEEKFETCH_CONFIG) return env.PEEKFETCH_CONFIG;
  if (process.platform === 'win32') return join(env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'peekfetch', 'config.json');
  return join(env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'peekfetch', 'config.json');
}

/** Load the user's config (JSON with comments allowed). Missing file = defaults. */
export function loadConfig(path = configPath(), { required = false } = {}) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    if (required) throw new Error(`cannot read config ${path}: ${err.code ?? err.message}`);
    return { ...DEFAULT_CONFIG };
  }
  let user;
  try {
    user = JSON.parse(stripJsonComments(text));
  } catch (err) {
    throw new Error(`invalid JSON in ${path}: ${err.message}`);
  }
  if (typeof user !== 'object' || user === null || Array.isArray(user)) throw new Error(`config ${path} must be a JSON object`);
  return { ...DEFAULT_CONFIG, ...user, labels: { ...DEFAULT_CONFIG.labels, ...(user.labels ?? {}) } };
}

export function defaultConfigText() {
  return JSON.stringify(DEFAULT_CONFIG, null, 2) + '\n';
}
