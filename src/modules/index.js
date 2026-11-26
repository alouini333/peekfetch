import system from './system.js';
import packages from './packages.js';
import terminal from './terminal.js';
import desktop from './desktop.js';
import hardware from './hardware.js';

export const MODULES = new Map([...system, ...packages, ...terminal, ...desktop, ...hardware].map((m) => [m.key, m]));

/** Layout-only modules, drawn by the renderer rather than detected. */
export const LAYOUT_MODULES = new Set(['separator', 'break', 'colors']);

export const DEFAULT_MODULES = [
  'title', 'separator',
  'os', 'host', 'kernel', 'uptime', 'packages', 'shell', 'resolution', 'de', 'wm', 'theme', 'icons',
  'terminal', 'font', 'gpu', 'cpu', 'memory', 'swap', 'disk', 'battery', 'locale',
  'break', 'colors',
];

export const ALL_MODULE_KEYS = [...MODULES.keys(), ...LAYOUT_MODULES];

/**
 * Turn whatever a module's get() returned into { entries: [{ label, text }], data }.
 * Modules may return: null, a string, an array of strings or entries, or { text, data }.
 */
export function normalizeResult(mod, result) {
  const label = mod.label;
  if (result === null || result === undefined || result === '') return { entries: [], data: null };
  if (typeof result === 'string') return { entries: [{ label, text: result }], data: result };
  if (Array.isArray(result)) {
    const entries = result
      .filter((r) => r !== null && r !== undefined && r !== '')
      .map((r) => (typeof r === 'string' ? { label, text: r } : { label: r.label ?? label, text: r.text }));
    const data = result.map((r) => (typeof r === 'string' ? r : r.data ?? r.text));
    return { entries, data: data.length === 1 ? data[0] : data };
  }
  const texts = Array.isArray(result.text) ? result.text : [result.text];
  return {
    entries: texts.filter(Boolean).map((text) => ({ label, text })),
    data: result.data ?? result.text,
  };
}
