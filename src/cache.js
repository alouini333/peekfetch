// A tiny JSON file cache for probes that are slow but rarely change (e.g. the Mac model name).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function cacheDir() {
  const env = process.env;
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Caches', 'peekfetch');
  if (process.platform === 'win32') return join(env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'peekfetch', 'Cache');
  return join(env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'peekfetch');
}

export function createCache({ enabled = true, dir = cacheDir() } = {}) {
  const file = join(dir, 'cache.json');
  let data = null;
  let dirty = false;

  const load = () => {
    if (data) return data;
    try {
      data = enabled ? JSON.parse(readFileSync(file, 'utf8')) : {};
    } catch {
      data = {};
    }
    return data;
  };

  return {
    /** Return the cached value for `key`, or compute, store and return it. */
    async remember(key, compute, ttlMs = Infinity) {
      const store = load();
      const hit = store[key];
      if (enabled && hit && (ttlMs === Infinity || Date.now() - hit.t < ttlMs)) return hit.v;
      const value = await compute();
      if (value !== null && value !== undefined) {
        store[key] = { t: Date.now(), v: value };
        dirty = true;
      }
      return value;
    },
    flush() {
      if (!enabled || !dirty) return;
      try {
        mkdirSync(dir, { recursive: true });
        writeFileSync(file, JSON.stringify(data));
      } catch {
        // A read-only home directory should never break the output.
      }
    },
  };
}
