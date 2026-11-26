// Small, failure-tolerant wrappers around child processes and the filesystem.
// Every probe in peekfetch may fail (missing tool, sandbox, odd OS); failures resolve to null.

import { execFile } from 'node:child_process';
import { access, readFile, readdir, constants } from 'node:fs/promises';
import { delimiter, join } from 'node:path';

const C_LOCALE = { ...process.env, LC_ALL: 'C', LANG: 'C' };

/** Run a command, resolve to stdout (string) or null. Never throws. */
export function run(cmd, args = [], { timeout = 2000, env = C_LOCALE, input } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = execFile(
        cmd,
        args,
        { timeout, env, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true },
        (err, stdout) => {
          // Some tools exit non-zero yet print what we need; keep stdout when there is any.
          if (err && !stdout) resolve(null);
          else resolve(stdout);
        },
      );
    } catch {
      resolve(null);
      return;
    }
    if (input !== undefined) child.stdin?.end(input);
  });
}

const whichCache = new Map();

/** Resolve an executable on PATH without spawning `which`. */
export function which(name) {
  if (whichCache.has(name)) return whichCache.get(name);
  const promise = (async () => {
    const dirs = (process.env.PATH ?? '').split(delimiter).filter(Boolean);
    const exts = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : [''];
    for (const dir of dirs) {
      for (const ext of exts) {
        const candidate = join(dir, name + ext);
        try {
          await access(candidate, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
          return candidate;
        } catch {
          // keep looking
        }
      }
    }
    return null;
  })();
  whichCache.set(name, promise);
  return promise;
}

export async function readText(path) {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

/** Count directory entries (optionally only those passing `filter`). null if the dir is missing. */
export async function countDir(path, filter = (name) => !name.startsWith('.')) {
  try {
    const entries = await readdir(path);
    return entries.filter(filter).length;
  } catch {
    return null;
  }
}

export async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

/** Race a promise against a timer; resolves to `fallback` on timeout. */
export function withTimeout(promise, ms, fallback = null) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
