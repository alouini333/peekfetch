import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { run, readText, which } from '../exec.js';
import { parseIni, parseXrandr } from '../parsers.js';

const isWayland = (env) => Boolean(env.WAYLAND_DISPLAY) || env.XDG_SESSION_TYPE === 'wayland';

// Window managers / compositors recognised by process name: name -> display name.
const LINUX_WMS = {
  sway: 'Sway', hyprland: 'Hyprland', Hyprland: 'Hyprland', river: 'river', wayfire: 'Wayfire', niri: 'niri', labwc: 'labwc',
  'kwin_wayland': 'KWin', 'kwin_x11': 'KWin', kwin: 'KWin', 'gnome-shell': 'Mutter', mutter: 'Mutter', weston: 'Weston',
  'cosmic-comp': 'cosmic-comp', i3: 'i3', bspwm: 'bspwm', openbox: 'Openbox', xfwm4: 'Xfwm4', awesome: 'awesome', dwm: 'dwm',
  herbstluftwm: 'herbstluftwm', qtile: 'Qtile', xmonad: 'xmonad', fluxbox: 'Fluxbox', icewm: 'IceWM', marco: 'Marco',
  muffin: 'Muffin', 'cinnamon': 'Muffin', budgie_wm: 'Budgie WM', 'budgie-wm': 'Budgie WM', spectrwm: 'spectrwm', leftwm: 'LeftWM',
  dwl: 'dwl', 'gala': 'Gala', enlightenment: 'Enlightenment', compiz: 'Compiz', 'wmaker': 'Window Maker',
};

const MAC_WMS = { yabai: 'yabai', AeroSpace: 'AeroSpace', Amethyst: 'Amethyst', Rectangle: 'Rectangle', chunkwm: 'chunkwm', Spectacle: 'Spectacle', Magnet: 'Magnet', Moom: 'Moom' };

// Desktop names as they appear in XDG_CURRENT_DESKTOP -> display name. WM-only sessions map to null.
const DES = {
  gnome: 'GNOME', kde: 'Plasma', plasma: 'Plasma', 'x-cinnamon': 'Cinnamon', cinnamon: 'Cinnamon', xfce: 'Xfce', mate: 'MATE',
  lxqt: 'LXQt', lxde: 'LXDE', budgie: 'Budgie', unity: 'Unity', pantheon: 'Pantheon', deepin: 'Deepin', cosmic: 'COSMIC',
  enlightenment: 'Enlightenment', trinity: 'Trinity', ukui: 'UKUI',
};

const DE_VERSION = {
  Plasma: ['plasmashell', ['--version']],
  GNOME: ['gnome-shell', ['--version']],
  Xfce: ['xfce4-session', ['--version']],
  Cinnamon: ['cinnamon', ['--version']],
  MATE: ['mate-session', ['--version']],
};

async function detectDe(ctx) {
  if (ctx.platform === 'darwin') return 'Aqua';
  if (ctx.platform === 'win32') return 'Fluent';
  const raw = ctx.env.XDG_CURRENT_DESKTOP ?? ctx.env.DESKTOP_SESSION ?? (ctx.env.KDE_FULL_SESSION ? 'KDE' : null);
  if (!raw) return null;
  const parts = raw.split(':').map((p) => p.trim().toLowerCase());
  const known = parts.map((p) => DES[p] ?? DES[p.replace(/^ubuntu-?/, '')]).find(Boolean);
  if (!known) return Object.values(LINUX_WMS).some((w) => w.toLowerCase() === parts[0]) ? null : raw.split(':')[0];
  const probe = DE_VERSION[known];
  if (probe && (await which(probe[0]))) {
    const version = /(\d+(?:\.\d+)+)/.exec((await run(probe[0], probe[1], { timeout: 1000 })) ?? '')?.[1];
    if (version) return `${known} ${version}`;
  }
  return known;
}

async function detectWm(ctx) {
  const procs = await ctx.processes();
  const names = new Set([...(procs?.values() ?? [])].map((p) => p.name));
  if (ctx.platform === 'darwin') {
    const tiling = Object.keys(MAC_WMS).find((n) => names.has(n));
    return tiling ? MAC_WMS[tiling] : 'Quartz Compositor';
  }
  if (ctx.platform === 'win32') return names.has('komorebi') ? 'komorebi' : 'Desktop Window Manager';

  if (!isWayland(ctx.env) && ctx.env.DISPLAY && (await which('xprop'))) {
    // EWMH: the root window points at a child window that carries the WM's name.
    const root = await run('xprop', ['-root', '-notype', '_NET_SUPPORTING_WM_CHECK']);
    const id = /\s(0x[0-9a-f]+)/i.exec(root ?? '')?.[1];
    if (id) {
      const out = await run('xprop', ['-id', id, '-notype', '-len', '100', '-f', '_NET_WM_NAME', '8t']);
      const name = /_NET_WM_NAME = "([^"]+)"/.exec(out ?? '')?.[1];
      if (name) return name;
    }
  }
  const hit = Object.keys(LINUX_WMS).find((n) => names.has(n));
  if (hit) return LINUX_WMS[hit];
  return null;
}

const MAC_ACCENTS = { '-1': 'Graphite', 0: 'Red', 1: 'Orange', 2: 'Yellow', 3: 'Green', 4: 'Blue', 5: 'Purple', 6: 'Pink' };

async function detectTheme(ctx) {
  if (ctx.platform === 'darwin') {
    const read = (key) => run('defaults', ['read', '-g', key], { timeout: 1000 }).then((o) => o?.trim() ?? null);
    const [style, accent, auto] = await Promise.all([read('AppleInterfaceStyle'), read('AppleAccentColor'), read('AppleInterfaceStyleSwitchesAutomatically')]);
    const mode = auto === '1' ? 'Auto' : style === 'Dark' ? 'Dark' : 'Light';
    const color = accent === null ? 'Multicolor' : MAC_ACCENTS[accent] ?? 'Blue';
    return `${color} (${mode})`;
  }
  if (ctx.platform === 'win32') {
    const out = await run('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize', '/v', 'AppsUseLightTheme']);
    const light = /0x1/.test(out ?? '');
    return out ? (light ? 'Light' : 'Dark') : null;
  }
  return (await gtkSetting(ctx, 'gtk-theme-name', 'gtk-theme')) ?? kdeSetting(ctx, 'General', 'ColorScheme');
}

async function gtkSetting(ctx, iniKey, gsettingsKey) {
  const xdg = ctx.env.XDG_CONFIG_HOME ?? join(ctx.home, '.config');
  if (await which('gsettings')) {
    const out = (await run('gsettings', ['get', 'org.gnome.desktop.interface', gsettingsKey], { timeout: 1000 }))?.trim().replace(/^'|'$/g, '');
    if (out) return `${out} [GTK]`;
  }
  for (const v of ['gtk-4.0', 'gtk-3.0']) {
    const value = parseIni(await readText(join(xdg, v, 'settings.ini')))?.Settings?.[iniKey];
    if (value) return `${value} [GTK${v[4]}]`;
  }
  return null;
}

async function kdeSetting(ctx, section, key) {
  const xdg = ctx.env.XDG_CONFIG_HOME ?? join(ctx.home, '.config');
  const value = parseIni(await readText(join(xdg, 'kdeglobals')))?.[section]?.[key];
  return value ? `${value} [Qt]` : null;
}

async function detectResolution(ctx) {
  if (ctx.platform === 'darwin') {
    const { displays } = (await ctx.darwinDisplays()) ?? { displays: [] };
    return displays.map((d) => `${d.width}x${d.height}${d.refresh ? ` @ ${d.refresh}Hz` : ''}`);
  }
  if (ctx.platform === 'win32') {
    const gpus = (await ctx.windowsInfo())?.gpu ?? [];
    return gpus
      .filter((g) => g.CurrentHorizontalResolution)
      // A refresh rate of 0 or 1 means "hardware default" (common in VMs), not 1 Hz.
      .map((g) => `${g.CurrentHorizontalResolution}x${g.CurrentVerticalResolution}${g.CurrentRefreshRate > 1 ? ` @ ${g.CurrentRefreshRate}Hz` : ''}`);
  }
  if (ctx.env.DISPLAY && (await which('xrandr'))) {
    const modes = parseXrandr(await run('xrandr', ['--current'], { timeout: 1500 }));
    if (modes.length) return modes;
  }
  // Wayland / no X: read the preferred mode of every connected DRM connector.
  const connectors = (await readdir('/sys/class/drm').catch(() => [])).filter((c) => /^card\d+-/.test(c));
  const out = [];
  for (const c of connectors) {
    if ((await readText(`/sys/class/drm/${c}/status`))?.trim() !== 'connected') continue;
    const mode = (await readText(`/sys/class/drm/${c}/modes`))?.split('\n')[0]?.trim();
    if (mode) out.push(mode);
  }
  return out;
}

export default [
  { key: 'resolution', label: 'Resolution', get: async (ctx) => (await detectResolution(ctx)).join(', ') || null },
  { key: 'de', label: 'DE', get: detectDe },
  { key: 'wm', label: 'WM', get: detectWm },
  { key: 'theme', label: 'Theme', get: detectTheme },
  {
    key: 'icons',
    label: 'Icons',
    async get(ctx) {
      if (ctx.platform !== 'linux') return null;
      return (await gtkSetting(ctx, 'gtk-icon-theme-name', 'icon-theme')) ?? kdeSetting(ctx, 'Icons', 'Theme');
    },
  },
];
