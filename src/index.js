import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs, HELP } from './cli.js';
import { loadConfig, configPath, defaultConfigText } from './config.js';
import { createCache } from './cache.js';
import { createContext } from './context.js';
import { withTimeout } from './exec.js';
import { MODULES, LAYOUT_MODULES, ALL_MODULE_KEYS, normalizeResult } from './modules/index.js';
import { distro } from './modules/system.js';
import { findLogo, listLogos, logoFromText } from './logos/index.js';
import { colorizeLogo, textPalette, infoLines, compose } from './render.js';

const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

function shouldColor(args, env, stream) {
  if (args.noColor) return false;
  if (args.forceColor || (env.FORCE_COLOR && env.FORCE_COLOR !== '0')) return true;
  if ('NO_COLOR' in env && env.NO_COLOR !== '') return false;
  return Boolean(stream.isTTY) && env.TERM !== 'dumb';
}

/** Run every module concurrently; each gets `timeout` ms before it is dropped. */
async function detect(keys, ctx, timeout) {
  return Promise.all(
    keys.map(async (key) => {
      if (LAYOUT_MODULES.has(key)) return { key, entries: [], data: null, ms: 0 };
      const mod = MODULES.get(key);
      const t0 = performance.now();
      let raw = null;
      let error = null;
      try {
        raw = await withTimeout(Promise.resolve().then(() => mod.get(ctx)), timeout, null);
      } catch (err) {
        error = err;
      }
      return { key, ...normalizeResult(mod, raw), ms: performance.now() - t0, error };
    }),
  );
}

async function pickLogo(config, ctx) {
  if (config.logo === 'none') return null;
  if (config.logo && config.logo !== 'auto') {
    // Only path-like values are files, so `--logo arch` never picks up a stray ./arch file.
    if (/[\\/.]/.test(config.logo) && existsSync(config.logo)) return logoFromText(readFileSync(config.logo, 'utf8'), config.logoColors ?? undefined);
    return findLogo([config.logo], { small: config.smallLogo });
  }
  const d = await distro(ctx);
  return findLogo(d?.logoNames ?? ['Linux'], { small: config.smallLogo });
}

export async function main(argv, { stdout = process.stdout, stderr = process.stderr, env = process.env } = {}) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    stderr.write(`peekfetch: ${err.message}\nTry 'peekfetch --help'.\n`);
    return 2;
  }

  if (args.help) return stdout.write(HELP), 0;
  if (args.version) return stdout.write(`peekfetch ${VERSION}\n`), 0;
  if (args.listLogos) return stdout.write(listLogos().join('\n') + '\n'), 0;
  if (args.listModules) return stdout.write(ALL_MODULE_KEYS.join('\n') + '\n'), 0;
  if (args.printConfig) return stdout.write(defaultConfigText()), 0;

  const path = args.config ?? configPath(env);
  if (args.genConfig) {
    if (existsSync(path) && !args.force) {
      stderr.write(`peekfetch: ${path} already exists (use --force to overwrite)\n`);
      return 1;
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, defaultConfigText());
    stdout.write(`wrote ${path}\n`);
    return 0;
  }

  let config;
  try {
    config = loadConfig(path, { required: Boolean(args.config) });
  } catch (err) {
    stderr.write(`peekfetch: ${err.message}\n`);
    return 1;
  }

  // CLI flags win over the config file.
  if (args.modules) config.modules = args.modules;
  if (args.logo) config.logo = args.logo;
  if (args.noLogo || args.stdout) config.logo = 'none';
  if (args.small) config.smallLogo = true;
  if (args.bars) config.bars = true;
  if (args.logoColors) config.logoColors = args.logoColors;

  const unknown = config.modules.filter((k) => !MODULES.has(k) && !LAYOUT_MODULES.has(k));
  if (unknown.length) {
    stderr.write(`peekfetch: unknown module(s): ${unknown.join(', ')} (see --list-modules)\n`);
    return 2;
  }

  const useColor = !args.json && !args.stdout && shouldColor(args, env, stdout);
  const cache = createCache({ enabled: !args.noCache });
  const ctx = createContext({ config: { ...config, useColor }, cache, env });

  const keys = args.json ? config.modules.filter((k) => !LAYOUT_MODULES.has(k)) : config.modules;
  const [results, logo] = await Promise.all([detect(keys, ctx, config.timeout), pickLogo(config, ctx)]);
  cache.flush();

  if (args.json) {
    const out = Object.fromEntries(results.map((r) => [r.key, r.data ?? null]));
    stdout.write(JSON.stringify(out, null, 2) + '\n');
  } else {
    const columns = stdout.isTTY && stdout.columns ? stdout.columns : Infinity;
    // Text colors come from the distro logo even when the logo itself is hidden.
    const colorSource = logo ?? (useColor ? await pickLogo({ ...config, logo: 'auto' }, ctx) : null);
    const colors = config.logoColors ?? colorSource?.colors ?? [];
    let art =logo ? colorizeLogo(config.logoColors ? { ...logo, colors } : logo, { useColor, bold: config.bold }) : null;

    // Narrow terminal: try the small logo, then drop the logo rather than wrapping lines.
    const MIN_INFO = 30;
    if (art && art.width + config.gap + MIN_INFO > columns) {
      const small = config.smallLogo ? null : await pickLogo({ ...config, smallLogo: true }, ctx);
      const smallArt = small && /_small$/i.test(small.name) ? colorizeLogo(small, { useColor, bold: config.bold }) : null;
      art = smallArt && smallArt.width + config.gap + MIN_INFO <= columns ? smallArt : null;
    }

    const palette = textPalette(colors, config.textColors, useColor);
    const lines = infoLines(results, { config, palette, useColor });
    stdout.write(compose(art, lines, { gap: config.gap, columns }));
  }

  if (args.timing) {
    const rows = [...results].filter((r) => r.ms > 0).sort((a, b) => b.ms - a.ms);
    stderr.write(rows.map((r) => `${r.key.padEnd(12)} ${r.ms.toFixed(1).padStart(7)} ms${r.error ? `  (error: ${r.error.message})` : ''}`).join('\n') + '\n');
  }
  return 0;
}
