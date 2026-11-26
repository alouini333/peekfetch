import { join, basename } from 'node:path';
import { run, readText, which } from '../exec.js';
import { parseShellVersion, parseConfLines, stripJsonComments } from '../parsers.js';

const SHELLS = new Set([
  'bash', 'zsh', 'fish', 'nu', 'nushell', 'sh', 'dash', 'ash', 'ksh', 'mksh', 'oksh', 'loksh',
  'tcsh', 'csh', 'elvish', 'xonsh', 'ion', 'osh', 'ysh', 'yash', 'pwsh', 'powershell', 'cmd', 'murex',
]);

// Processes that sit between us and the terminal and should be walked past.
const WRAPPERS = new Set(['node', 'nodejs', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'deno', 'sudo', 'doas', 'su', 'env', 'time', 'peekfetch', 'login', 'script', 'nix', 'direnv']);
const STOPS = new Set(['launchd', 'init', 'systemd', 'kernel_task', 'explorer', 'services', 'wininit', 'svchost']);

const normalizeName = (n) => basename(String(n ?? '')).replace(/^-/, '').replace(/\.exe$/i, '').toLowerCase();

/** The interactive shell that launched us (not just $SHELL, which is only the login shell). */
function detectShell(ctx) {
  return ctx.once('shell', async () => {
    const chain = (await ctx.ancestors()) ?? [];
    const shells = chain.filter((p) => SHELLS.has(normalizeName(p.name)));
    // `npx peekfetch` runs us through `sh -c`, so prefer the first shell that is not plain sh.
    const pick = shells.find((p) => !['sh', 'dash'].includes(normalizeName(p.name))) ?? shells[0];
    let name = pick ? normalizeName(pick.name) : null;
    let path = pick?.path?.startsWith('/') ? pick.path.replace(/^-/, '') : null;
    if (!name && ctx.env.SHELL) {
      name = normalizeName(ctx.env.SHELL);
      path = ctx.env.SHELL;
    }
    if (!name && ctx.platform === 'win32') name = ctx.env.PSModulePath ? 'powershell' : 'cmd';
    if (!name) return null;
    if (!path && ctx.env.SHELL && normalizeName(ctx.env.SHELL) === name) path = ctx.env.SHELL;
    path ??= await which(name);
    return { name, path };
  });
}

/** Terminal emulator: TERM_PROGRAM and friends first, then walk up the process tree. */
function detectTerminal(ctx) {
  return ctx.once('terminal', async () => {
    const env = ctx.env;
    const named = (id, name, version = env.TERM_PROGRAM_VERSION) => ({ id, name, version: version || null });

    if (env.TMUX || env.TERM_PROGRAM === 'tmux') return named('tmux', 'tmux');
    if (env.STY) return named('screen', 'GNU Screen', null);

    const PROGRAMS = {
      'iTerm.app': 'iTerm2',
      Apple_Terminal: 'Apple Terminal',
      vscode: 'VS Code',
      WezTerm: 'WezTerm',
      ghostty: 'Ghostty',
      Hyper: 'Hyper',
      Tabby: 'Tabby',
      WarpTerminal: 'Warp',
      rio: 'Rio',
      zed: 'Zed',
      kitty: 'kitty',
      alacritty: 'Alacritty',
    };
    if (env.TERM_PROGRAM && PROGRAMS[env.TERM_PROGRAM]) return named(env.TERM_PROGRAM, PROGRAMS[env.TERM_PROGRAM]);

    if (env.WT_SESSION) return named('windows-terminal', 'Windows Terminal', null);
    if (env.KITTY_WINDOW_ID || env.TERM === 'xterm-kitty') return named('kitty', 'kitty', null);
    if (env.ALACRITTY_WINDOW_ID || env.ALACRITTY_SOCKET || env.ALACRITTY_LOG) return named('alacritty', 'Alacritty', null);
    if (env.GHOSTTY_RESOURCES_DIR) return named('ghostty', 'Ghostty', null);
    if (env.WEZTERM_PANE) return named('WezTerm', 'WezTerm', null);
    if (env.KONSOLE_VERSION) return named('konsole', 'Konsole', null);
    if (env.TERMINATOR_UUID) return named('terminator', 'Terminator', null);
    if (env.TILIX_ID) return named('tilix', 'Tilix', null);
    if (env.TERMUX_VERSION) return named('termux', 'Termux', env.TERMUX_VERSION);
    if (env.GNOME_TERMINAL_SCREEN || env.GNOME_TERMINAL_SERVICE) return named('gnome-terminal', 'GNOME Terminal', null);
    if (env.TERM_PROGRAM) return named(env.TERM_PROGRAM, env.TERM_PROGRAM.replace(/\.app$/, ''));

    // Walk the process tree past shells and wrappers; the first other ancestor is the terminal.
    const PRETTY = {
      'gnome-terminal-server': 'GNOME Terminal', 'gnome-terminal-': 'GNOME Terminal', konsole: 'Konsole',
      'xfce4-terminal': 'Xfce Terminal', 'mate-terminal': 'MATE Terminal', 'lxterminal': 'LXTerminal',
      'qterminal': 'QTerminal', terminal: 'Terminal', urxvtd: 'urxvt', 'kgx': 'GNOME Console', 'ptyxis-agent': 'Ptyxis',
      foot: 'foot', footclient: 'foot', 'windowsterminal': 'Windows Terminal', conhost: 'Console Host', 'openconsole': 'Windows Terminal',
      code: 'VS Code', 'code helper': 'VS Code', cursor: 'Cursor',
    };
    for (const p of (await ctx.ancestors()) ?? []) {
      const n = normalizeName(p.name);
      if (SHELLS.has(n) || WRAPPERS.has(n)) continue;
      if (STOPS.has(n)) break;
      if (n.startsWith('sshd')) return named('ssh', `SSH${env.SSH_TTY ? ` (${env.SSH_TTY})` : ''}`, null);
      return named(n, PRETTY[n] ?? basename(p.name).replace(/^-/, '').replace(/\.exe$/i, ''), null);
    }
    if (env.SSH_CONNECTION) return named('ssh', 'SSH', null);
    return null;
  });
}

/** Font configured in the terminal emulator. Each terminal stores it somewhere different. */
async function detectFont(ctx, term) {
  const home = ctx.home;
  const xdg = ctx.env.XDG_CONFIG_HOME ?? join(home, '.config');
  const firstFile = async (paths) => {
    for (const p of paths) {
      const text = await readText(p);
      if (text) return text;
    }
    return null;
  };

  switch (term.id) {
    case 'Apple_Terminal': {
      const out = await run('osascript', ['-e', 'tell application "Terminal" to get {font name, font size} of window frontmost'], { timeout: 1500 });
      const m = /^(.+),\s*(\d+)/.exec(out?.trim() ?? '');
      return m ? `${m[1]} ${m[2]}` : null;
    }
    case 'iTerm.app': {
      const plist = join(home, 'Library/Preferences/com.googlecode.iterm2.plist');
      const json = await run('plutil', ['-extract', 'New Bookmarks', 'json', '-o', '-', plist]);
      try {
        const profiles = JSON.parse(json);
        const p = profiles.find((x) => x.Name === ctx.env.ITERM_PROFILE) ?? profiles[0];
        return p?.['Normal Font'] ?? null;
      } catch {
        return null;
      }
    }
    case 'kitty': {
      const conf = parseConfLines(await readText(join(xdg, 'kitty/kitty.conf')), /\s+/);
      return `${conf.font_family ?? 'monospace'} ${conf.font_size ?? '11.0'}`;
    }
    case 'alacritty': {
      const toml = await firstFile([join(xdg, 'alacritty/alacritty.toml'), join(home, '.alacritty.toml')]);
      if (!toml) return null;
      const family = /family\s*=\s*"([^"]+)"/.exec(toml)?.[1];
      const size = /^\s*size\s*=\s*([\d.]+)/m.exec(toml)?.[1];
      return family ? `${family}${size ? ` ${size}` : ''}` : null;
    }
    case 'ghostty': {
      const text = await firstFile([join(xdg, 'ghostty/config'), join(home, 'Library/Application Support/com.mitchellh.ghostty/config')]);
      const conf = parseConfLines(text);
      return `${conf['font-family'] ?? 'JetBrains Mono'} ${conf['font-size'] ?? '13'}`;
    }
    case 'WezTerm': {
      const lua = await firstFile([join(home, '.wezterm.lua'), join(xdg, 'wezterm/wezterm.lua')]);
      if (!lua) return 'JetBrains Mono 12';
      const family = /wezterm\.font(?:_with_fallback)?\s*\(\s*\{?\s*(?:family\s*=\s*)?["']([^"']+)/.exec(lua)?.[1];
      const size = /font_size\s*=\s*([\d.]+)/.exec(lua)?.[1];
      return `${family ?? 'JetBrains Mono'} ${size ?? '12'}`;
    }
    case 'foot': {
      const conf = parseConfLines(await readText(join(xdg, 'foot/foot.ini')));
      return conf.font ?? 'monospace 8';
    }
    case 'vscode': {
      const dir = { darwin: join(home, 'Library/Application Support/Code/User'), win32: join(ctx.env.APPDATA ?? '', 'Code/User') }[ctx.platform] ?? join(xdg, 'Code/User');
      const text = await readText(join(dir, 'settings.json'));
      try {
        const s = JSON.parse(stripJsonComments(text ?? '{}'));
        return s['terminal.integrated.fontFamily'] ?? s['editor.fontFamily'] ?? null;
      } catch {
        return null;
      }
    }
    case 'windows-terminal': {
      const text = await readText(join(ctx.env.LOCALAPPDATA ?? '', 'Packages/Microsoft.WindowsTerminal_8wekyb3d8bbwe/LocalState/settings.json'));
      return /"face"\s*:\s*"([^"]+)"/.exec(text ?? '')?.[1] ?? 'Cascadia Mono';
    }
    case 'gnome-terminal':
    case 'gnome-terminal-server': {
      const out = await run('gsettings', ['get', 'org.gnome.desktop.interface', 'monospace-font-name']);
      return out?.trim().replace(/^'|'$/g, '') || null;
    }
    default:
      return null;
  }
}

export default [
  {
    key: 'shell',
    label: 'Shell',
    async get(ctx) {
      const shell = await detectShell(ctx);
      if (!shell) return null;
      let version = null;
      // sh/dash have no --version flag (and macOS's /bin/sh would answer as bash 3.2).
      if (shell.path && !['sh', 'dash', 'ash', 'cmd', 'powershell'].includes(shell.name)) {
        version = parseShellVersion(shell.name, await run(shell.path, ['--version'], { timeout: 1000 }));
      }
      return { text: version ? `${shell.name} ${version}` : shell.name, data: { name: shell.name, version, path: shell.path } };
    },
  },
  {
    key: 'terminal',
    label: 'Terminal',
    async get(ctx) {
      const term = await detectTerminal(ctx);
      if (!term) return null;
      return { text: term.version ? `${term.name} ${term.version}` : term.name, data: term };
    },
  },
  {
    key: 'font',
    label: 'Terminal Font',
    async get(ctx) {
      const term = await detectTerminal(ctx);
      return term ? detectFont(ctx, term) : null;
    },
  },
];
