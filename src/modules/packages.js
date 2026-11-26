import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { countDir, readText, run, which } from '../exec.js';

const lines = (text) => (text ? text.split('\n').filter((l) => l.trim()).length : null);

// Each counter resolves to a number (installed packages) or null (manager absent).
// Where possible we read the package database from disk instead of spawning the
// package manager. neofetch spawns a process for every manager, which is most of its runtime.
const COUNTERS = {
  // Debian/Ubuntu: one stanza per package in the dpkg status file.
  dpkg: async () => {
    const text = await readText('/var/lib/dpkg/status');
    return text ? (text.match(/^Status: install ok installed$/gm) ?? []).length : null;
  },
  // Arch: one directory per installed package.
  pacman: () => countDir('/var/lib/pacman/local', (n) => n !== 'ALPM_DB_VERSION' && !n.startsWith('.')),
  // Alpine: one "P:" line per package.
  apk: async () => {
    const text = await readText('/lib/apk/db/installed');
    return text ? (text.match(/^P:/gm) ?? []).length : null;
  },
  // Gentoo: /var/db/pkg/<category>/<package>.
  emerge: async () => {
    const dirs = await readdir('/var/db/pkg').catch(() => null);
    if (!dirs) return null;
    const counts = await Promise.all(dirs.map((d) => countDir(join('/var/db/pkg', d))));
    return counts.reduce((a, b) => a + (b ?? 0), 0);
  },
  rpm: async () => ((await which('rpm')) ? lines(await run('rpm', ['-qa'], { timeout: 4000 })) : null),
  xbps: async () => ((await which('xbps-query')) ? lines(await run('xbps-query', ['-l'])) : null),
  'nix-user': async () => ((await which('nix-store')) ? lines(await run('nix-store', ['-q', '--requisites', join(homedir(), '.nix-profile')], { timeout: 4000 })) : null),
  'nix-system': async () =>
    (await which('nix-store')) ? lines(await run('nix-store', ['-q', '--requisites', '/run/current-system/sw'], { timeout: 4000 })) : null,
  flatpak: async () => {
    const counts = await Promise.all(
      ['/var/lib/flatpak/app', '/var/lib/flatpak/runtime', join(homedir(), '.local/share/flatpak/app'), join(homedir(), '.local/share/flatpak/runtime')].map((d) =>
        countDir(d),
      ),
    );
    return counts.some((c) => c !== null) ? counts.reduce((a, b) => a + (b ?? 0), 0) : null;
  },
  snap: () => countDir('/snap', (n) => !['bin', 'README'].includes(n) && !n.startsWith('.')),
  brew: async (ctx) => {
    const prefixes = [ctx.env.HOMEBREW_PREFIX, '/opt/homebrew', '/usr/local', '/home/linuxbrew/.linuxbrew', join(homedir(), '.linuxbrew')].filter(Boolean);
    for (const p of new Set(prefixes)) {
      const n = await countDir(join(p, 'Cellar'));
      if (n !== null) return n;
    }
    return null;
  },
  'brew-cask': async (ctx) => {
    const prefixes = [ctx.env.HOMEBREW_PREFIX, '/opt/homebrew', '/usr/local'].filter(Boolean);
    for (const p of new Set(prefixes)) {
      const n = await countDir(join(p, 'Caskroom'));
      if (n !== null) return n;
    }
    return null;
  },
  port: async () => {
    if (!(await which('port'))) return null;
    return lines(await run('port', ['-q', 'installed'], { timeout: 4000 }));
  },
  pkg: async () => ((await which('pkg')) ? lines(await run('pkg', ['info'], { timeout: 4000 })) : null),
  scoop: (ctx) => countDir(join(ctx.env.SCOOP ?? join(homedir(), 'scoop'), 'apps'), (n) => n !== 'scoop' && !n.startsWith('.')),
  choco: (ctx) => countDir(join(ctx.env.ChocolateyInstall ?? 'C:\\ProgramData\\chocolatey', 'lib')),
};

const BY_PLATFORM = {
  darwin: ['brew', 'brew-cask', 'port', 'nix-user', 'nix-system'],
  linux: ['dpkg', 'pacman', 'rpm', 'apk', 'xbps', 'emerge', 'nix-user', 'nix-system', 'flatpak', 'snap', 'brew'],
  android: ['dpkg', 'apk'],
  freebsd: ['pkg'],
  openbsd: ['pkg'],
  netbsd: ['pkg'],
  win32: ['scoop', 'choco'],
};

export default [
  {
    key: 'packages',
    label: 'Packages',
    async get(ctx) {
      const managers = BY_PLATFORM[ctx.platform] ?? [];
      const counts = await Promise.all(managers.map((m) => COUNTERS[m](ctx).catch(() => null)));
      const found = managers.map((m, i) => [m, counts[i]]).filter(([, n]) => n > 0);
      if (!found.length) return null;
      const total = found.reduce((a, [, n]) => a + n, 0);
      return {
        text: found.map(([m, n]) => `${n} (${m})`).join(', '),
        data: { total, managers: Object.fromEntries(found) },
      };
    },
  },
];
