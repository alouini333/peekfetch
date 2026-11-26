import os from 'node:os';
import { readdir, statfs } from 'node:fs/promises';
import { run, readText, which } from '../exec.js';
import {
  parseVmStat, macMemoryUsed, parseMeminfo, linuxMemory, parseSwapUsage, parsePmset, parseLspci, parseIoregGpu, parseCpuinfoModel,
} from '../parsers.js';
import { cleanCpuName, cleanGpuName, formatMHz, formatUsage, colorByLevel, bar } from '../format.js';

const usageOpts = (ctx) => ({ useColor: ctx.config.useColor, bars: ctx.config.bars, barWidth: ctx.config.barWidth });

async function cpu(ctx) {
  const cpus = os.cpus();
  let model = cpus[0]?.model?.trim() || null;
  let speed = null;
  let cores = cpus.length || null;
  let detail = null;

  if (ctx.platform === 'darwin') {
    model = (await run('sysctl', ['-n', 'machdep.cpu.brand_string']))?.trim() || model;
    const [p, e] = (await run('sysctl', ['-n', 'hw.perflevel0.logicalcpu', 'hw.perflevel1.logicalcpu']))?.trim().split('\n').map(Number) ?? [];
    if (p && e) detail = `${p}P + ${e}E`;
    // Node reports a bogus clock on Apple Silicon and the real one is not exposed via sysctl.
    if (os.arch() !== 'arm64') speed = Number((await run('sysctl', ['-n', 'hw.cpufrequency_max']))?.trim()) / 1e6 || cpus[0]?.speed || null;
  } else if (ctx.platform === 'linux' || ctx.platform === 'android') {
    const maxKHz = Number((await readText('/sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq'))?.trim());
    speed = maxKHz ? Math.round(maxKHz / 1000) : cpus[0]?.speed || null;
    if (!model || model === 'unknown' || /^\d+$/.test(model)) {
      // On ARM, Node reports "unknown"; /proc/cpuinfo has the implementer/part IDs.
      model = parseCpuinfoModel(await readText('/proc/cpuinfo')) ?? null;
    }
  } else {
    speed = cpus[0]?.speed || null;
  }
  if (!model) return null;

  const name = cleanCpuName(model);
  const text = `${name}${cores ? ` (${cores})` : ''}${speed ? ` @ ${formatMHz(speed)}` : ''}${detail ? ` [${detail}]` : ''}`;
  return { text, data: { model: name, cores, speedMHz: speed, layout: detail } };
}

async function gpu(ctx) {
  let gpus = [];
  if (ctx.platform === 'darwin') {
    // ioreg answers in ~30 ms; system_profiler (what neofetch uses) takes ~300 ms.
    gpus = parseIoregGpu(await run('ioreg', ['-rc', 'IOAccelerator', '-d1']));
    if (!gpus.length) gpus = (await ctx.darwinDisplays())?.gpus ?? [];
    return gpus.map((g) => (g.cores ? `${g.name} (${g.cores} cores)` : g.name));
  }
  if (ctx.platform === 'win32') {
    return ((await ctx.windowsInfo())?.gpu ?? []).map((g) => g.Name).filter(Boolean);
  }
  if (await which('lspci')) {
    gpus = parseLspci(await run('lspci', ['-mm'], { timeout: 1500 }));
    if (gpus.length) return gpus.map((g) => cleanGpuName(g.vendor, g.device));
  }
  // No lspci (containers, minimal installs, ARM boards): fall back to the DRM driver name.
  const cards = (await readdir('/sys/class/drm').catch(() => [])).filter((c) => /^card\d+$/.test(c));
  const VENDORS = { '0x10de': 'NVIDIA', '0x1002': 'AMD', '0x8086': 'Intel' };
  const out = [];
  for (const c of cards) {
    const vendor = (await readText(`/sys/class/drm/${c}/device/vendor`))?.trim();
    const driver = /DRIVER=(.+)/.exec((await readText(`/sys/class/drm/${c}/device/uevent`)) ?? '')?.[1];
    const name = [VENDORS[vendor], driver].filter(Boolean).join(' ');
    if (name) out.push(name);
  }
  return out;
}

async function memory(ctx) {
  let total = os.totalmem();
  let used = total - os.freemem();
  if (ctx.platform === 'darwin') {
    const vm = await run('vm_stat');
    if (vm) used = macMemoryUsed(parseVmStat(vm));
  } else if (ctx.platform === 'linux' || ctx.platform === 'android') {
    const mem = linuxMemory(parseMeminfo(await readText('/proc/meminfo')));
    if (mem) ({ total, used } = mem);
  }
  return { text: formatUsage(used, total, usageOpts(ctx)), data: { used, total } };
}

async function swap(ctx) {
  let s = null;
  if (ctx.platform === 'darwin') s = parseSwapUsage(await run('sysctl', ['-n', 'vm.swapusage']));
  else if (ctx.platform === 'linux' || ctx.platform === 'android') {
    const m = parseMeminfo(await readText('/proc/meminfo'));
    if (m.SwapTotal !== undefined) s = { total: m.SwapTotal, used: m.SwapTotal - (m.SwapFree ?? 0) };
  }
  if (!s || !s.total) return null;
  return { text: formatUsage(s.used, s.total, usageOpts(ctx)), data: s };
}

async function disk(ctx) {
  const paths = ctx.config.disks ?? [ctx.platform === 'win32' ? `${ctx.env.SystemDrive ?? 'C:'}\\` : '/'];
  const lines = [];
  for (const path of paths) {
    try {
      const s = await statfs(path);
      const total = s.blocks * s.bsize;
      const free = s.bfree * s.bsize;
      const avail = s.bavail * s.bsize;
      const used = total - free;
      // Same math as df: percentage of the space a normal user can use (excludes root-reserved blocks).
      const shown = { used, total: used + avail };
      lines.push({ label: `Disk (${path})`, text: formatUsage(shown.used, shown.total, usageOpts(ctx)), data: { path, used, total, available: avail } });
    } catch {
      // Path missing or not a filesystem: skip it.
    }
  }
  return lines;
}

async function battery(ctx) {
  let b = null;
  if (ctx.platform === 'darwin') {
    b = parsePmset(await run('pmset', ['-g', 'batt']));
  } else if (ctx.platform === 'linux' || ctx.platform === 'android') {
    const supplies = (await readdir('/sys/class/power_supply').catch(() => [])).filter((n) => /^(BAT|battery|CMB)/i.test(n));
    for (const s of supplies) {
      const pct = Number((await readText(`/sys/class/power_supply/${s}/capacity`))?.trim());
      if (Number.isFinite(pct)) {
        b = { percent: pct, state: (await readText(`/sys/class/power_supply/${s}/status`))?.trim().toLowerCase() ?? null, remaining: null };
        break;
      }
    }
  } else if (ctx.platform === 'win32') {
    const w = (await ctx.windowsInfo())?.bat?.[0];
    if (w?.EstimatedChargeRemaining !== undefined) b = { percent: w.EstimatedChargeRemaining, state: w.BatteryStatus === 2 ? 'charging' : 'discharging', remaining: null };
  }
  if (!b) return null;
  const details = [b.state, b.remaining && `${b.remaining} left`].filter(Boolean).join(', ');
  // A battery is "good" when full, so invert the usage color scale.
  const pctText = colorByLevel(`${b.percent}%`, 100 - b.percent, ctx.config.useColor);
  const barText = ctx.config.bars ? `${bar(100 - b.percent, ctx.config.barWidth, ctx.config.useColor)} ` : '';
  return { text: `${barText}${pctText}${details ? ` (${details})` : ''}`, data: b };
}

function localIp() {
  const SKIP = /^(lo|docker|br-|veth|virbr|vmnet|vboxnet|utun|awdl|llw|bridge|tailscale|zt|vEthernet)/i;
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    if (SKIP.test(name)) continue;
    const v4 = addrs?.find((a) => a.family === 'IPv4' && !a.internal);
    if (v4) return { text: `${v4.cidr ?? v4.address} (${name})`, data: { address: v4.address, cidr: v4.cidr, interface: name } };
  }
  return null;
}

export default [
  { key: 'cpu', label: 'CPU', get: cpu },
  { key: 'gpu', label: 'GPU', get: gpu },
  { key: 'memory', label: 'Memory', get: memory },
  { key: 'swap', label: 'Swap', get: swap },
  { key: 'disk', label: 'Disk', get: disk },
  { key: 'battery', label: 'Battery', get: battery },
  { key: 'ip', label: 'Local IP', get: localIp },
];
