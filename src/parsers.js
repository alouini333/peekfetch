// Pure parsers for the text that system tools print.
// Each one takes a string and returns data, so they can be tested against fixtures.

/** /etc/os-release, /etc/lsb-release: KEY=value with optional quotes. */
export function parseOsRelease(text) {
  const out = {};
  for (const line of String(text ?? '').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v.replace(/\\(["'$`\\])/g, '$1');
  }
  return out;
}

/** macOS `sw_vers`. */
export function parseSwVers(text) {
  const get = (k) => new RegExp(`^${k}:\\s*(.+)$`, 'm').exec(text ?? '')?.[1]?.trim() ?? null;
  return { name: get('ProductName'), version: get('ProductVersion'), build: get('BuildVersion') };
}

const MACOS_NAMES = [
  ['26', 'Tahoe'],
  ['15', 'Sequoia'],
  ['14', 'Sonoma'],
  ['13', 'Ventura'],
  ['12', 'Monterey'],
  ['11', 'Big Sur'],
  ['10.15', 'Catalina'],
  ['10.14', 'Mojave'],
  ['10.13', 'High Sierra'],
  ['10.12', 'Sierra'],
  ['10.11', 'El Capitan'],
  ['10.10', 'Yosemite'],
];

export function macosCodename(version) {
  if (!version) return null;
  const hit = MACOS_NAMES.find(([v]) => version === v || version.startsWith(v + '.'));
  return hit ? hit[1] : null;
}

/**
 * macOS `vm_stat`. Returns the page size and page counts.
 *
 * neofetch multiplies page counts by 4 KiB. Apple Silicon uses 16 KiB pages, so neofetch
 * under-reports used memory by 4x there. We read the page size from the header instead.
 */
export function parseVmStat(text) {
  const str = String(text ?? '');
  const pageSize = Number(/page size of (\d+) bytes/.exec(str)?.[1] ?? 4096);
  const pages = {};
  for (const line of str.split('\n')) {
    const m = /^"?([^":]+)"?:\s+(\d+)\.?\s*$/.exec(line.trim());
    if (m) pages[m[1].trim()] = Number(m[2]);
  }
  return { pageSize, pages };
}

/**
 * "Memory Used" as Activity Monitor shows it: app memory + wired + compressed.
 * App memory = anonymous (internal) pages - purgeable pages.
 */
export function macMemoryUsed({ pageSize, pages }) {
  const p = (k) => pages[k] ?? 0;
  const anonymous = pages['Anonymous pages'] ?? p('Pages active') + p('Pages inactive') + p('Pages speculative') - p('File-backed pages');
  const used = anonymous - p('Pages purgeable') + p('Pages wired down') + p('Pages occupied by compressor');
  return Math.max(0, used) * pageSize;
}

/** Linux /proc/meminfo, values converted to bytes. */
export function parseMeminfo(text) {
  const out = {};
  for (const line of String(text ?? '').split('\n')) {
    const m = /^(\w+(?:\(\w+\))?):\s+(\d+)(?:\s+kB)?/.exec(line);
    if (m) out[m[1]] = Number(m[2]) * 1024;
  }
  return out;
}

/** Linux used memory: MemTotal - MemAvailable (what `free` and the kernel recommend). */
export function linuxMemory(meminfo) {
  const total = meminfo.MemTotal;
  if (!total) return null;
  const available =
    meminfo.MemAvailable ?? (meminfo.MemFree ?? 0) + (meminfo.Buffers ?? 0) + (meminfo.Cached ?? 0) + (meminfo.SReclaimable ?? 0) - (meminfo.Shmem ?? 0);
  return { total, used: Math.max(0, total - available) };
}

/** macOS `sysctl -n vm.swapusage`: "total = 2048.00M  used = 1035.25M  free = 1012.75M  (encrypted)". */
export function parseSwapUsage(text) {
  const unit = { K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };
  const get = (k) => {
    const m = new RegExp(`${k}\\s*=\\s*([\\d.]+)([KMGT])`).exec(text ?? '');
    return m ? Number(m[1]) * unit[m[2]] : null;
  };
  const total = get('total');
  const used = get('used');
  return total === null || used === null ? null : { total, used };
}

/** macOS `pmset -g batt`. */
export function parsePmset(text) {
  const m = /(\d+)%;\s*([^;\n]+)(?:;\s*([^\n]*))?/.exec(text ?? '');
  if (!m) return null;
  const state = m[2].trim();
  const time = /(\d+:\d+) remaining/.exec(m[3] ?? '')?.[1] ?? null;
  return { percent: Number(m[1]), state, remaining: time };
}

/** `lspci -mm` lines for display controllers -> [{ vendor, device }]. */
export function parseLspci(text) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    const fields = [...line.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
    if (fields.length < 3) continue;
    if (!/VGA|3D|Display/i.test(fields[0])) continue;
    out.push({ vendor: fields[1], device: fields[2] });
  }
  return out;
}

/** `xrandr --current`: active modes are marked with `*`. */
export function parseXrandr(text) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    const m = /^\s+(\d+x\d+)\s+(.*)$/.exec(line);
    if (!m || !m[2].includes('*')) continue;
    const rate = /([\d.]+)\*/.exec(m[2])?.[1];
    out.push(rate ? `${m[1]} @ ${Math.round(Number(rate))}Hz` : m[1]);
  }
  return out;
}

/** `system_profiler SPDisplaysDataType -json`. */
export function parseSystemProfilerDisplays(json) {
  let data;
  try {
    data = typeof json === 'string' ? JSON.parse(json) : json;
  } catch {
    return { gpus: [], displays: [] };
  }
  const gpus = [];
  const displays = [];
  for (const gpu of data?.SPDisplaysDataType ?? []) {
    const name = gpu.sppci_model ?? gpu._name;
    if (name) gpus.push({ name, cores: gpu.sppci_cores ? Number(gpu.sppci_cores) : null });
    for (const d of gpu.spdisplays_ndrvs ?? []) {
      const res = /(\d+)\s*x\s*(\d+)(?:\s*@\s*([\d.]+)\s*Hz)?/.exec(d._spdisplays_resolution ?? d._spdisplays_pixels ?? '');
      if (!res) continue;
      displays.push({
        name: d._name ?? null,
        width: Number(res[1]),
        height: Number(res[2]),
        refresh: res[3] ? Math.round(Number(res[3])) : null,
        main: d.spdisplays_main === 'spdisplays_yes',
      });
    }
  }
  return { gpus, displays };
}

/** `ioreg -rc IOAccelerator -d1`: GPU model and core count on Apple Silicon. */
export function parseIoregGpu(text) {
  const out = [];
  for (const block of String(text ?? '').split(/\n(?=\+-o )/)) {
    const model = /"model" = (?:<)?"([^"]+)"/.exec(block)?.[1];
    if (!model) continue;
    const cores = /"gpu-core-count" = (\d+)/.exec(block)?.[1];
    out.push({ name: model, cores: cores ? Number(cores) : null });
  }
  return out;
}

/** `ps -A -o pid=,ppid=,comm=` -> Map(pid -> { ppid, name, path }). */
export function parsePs(text) {
  const map = new Map();
  for (const line of String(text ?? '').split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    const path = m[3].replace(/^-/, '');
    map.set(Number(m[1]), { ppid: Number(m[2]), path, name: path.split('/').pop() });
  }
  return map;
}

/** Linux /proc/<pid>/stat. The comm field is in parentheses and may contain spaces. */
export function parseProcStat(text) {
  const str = String(text ?? '');
  const open = str.indexOf('(');
  const close = str.lastIndexOf(')');
  if (open < 0 || close < 0) return null;
  const rest = str.slice(close + 2).split(' ');
  return { name: str.slice(open + 1, close), ppid: Number(rest[1]) };
}

const ARM_IMPLEMENTERS = {
  '0x41': 'ARM', '0x42': 'Broadcom', '0x43': 'Cavium', '0x48': 'HiSilicon', '0x4e': 'NVIDIA', '0x50': 'APM',
  '0x51': 'Qualcomm', '0x53': 'Samsung', '0x56': 'Marvell', '0x61': 'Apple', '0x69': 'Intel', '0xc0': 'Ampere',
};
const ARM_PARTS = {
  '0xd03': 'Cortex-A53', '0xd04': 'Cortex-A35', '0xd05': 'Cortex-A55', '0xd07': 'Cortex-A57', '0xd08': 'Cortex-A72',
  '0xd09': 'Cortex-A73', '0xd0a': 'Cortex-A75', '0xd0b': 'Cortex-A76', '0xd0c': 'Neoverse-N1', '0xd0d': 'Cortex-A77',
  '0xd40': 'Neoverse-V1', '0xd41': 'Cortex-A78', '0xd44': 'Cortex-X1', '0xd46': 'Cortex-A510', '0xd47': 'Cortex-A710',
  '0xd48': 'Cortex-X2', '0xd49': 'Neoverse-N2', '0xd4b': 'Cortex-A78C', '0xd4d': 'Cortex-A715', '0xd4e': 'Cortex-X3',
  '0xd4f': 'Neoverse-V2', '0xd80': 'Cortex-A520', '0xd81': 'Cortex-A720', '0xd82': 'Cortex-X4',
};

/**
 * CPU name from /proc/cpuinfo when Node's os.cpus() has none (common on ARM, where it
 * reports "unknown"). Note: "processor : 0" is the core index, not a name.
 */
export function parseCpuinfoModel(text) {
  const str = String(text ?? '');
  const field = (name) => new RegExp(`^${name}\\s*:\\s*(.+)$`, 'm').exec(str)?.[1]?.trim();
  const named = field('model name') ?? field('Hardware') ?? field('cpu model') ?? field('uarch');
  if (named) return named;
  const impl = field('CPU implementer')?.toLowerCase();
  if (!impl) return null;
  const vendor = ARM_IMPLEMENTERS[impl] ?? `ARM (implementer ${impl})`;
  const part = ARM_PARTS[field('CPU part')?.toLowerCase()];
  return impl === '0x41' && part ? `ARM ${part}` : part ? `${vendor} ${part}` : vendor;
}

/** Pull the version out of `<shell> --version` output. */
export function parseShellVersion(shell, text) {
  const str = String(text ?? '');
  const patterns = {
    bash: /version (\d+\.\d+(?:\.\d+)?)/,
    zsh: /zsh (\d+(?:\.\d+)+)/,
    fish: /version (\d+(?:\.\d+)+)/,
    pwsh: /PowerShell (\d+(?:\.\d+)+)/,
  };
  const m = (patterns[shell] ?? /(\d+(?:\.\d+)+)/).exec(str) ?? /(\d+(?:\.\d+)+)/.exec(str);
  return m ? m[1] : null;
}

/** Simple `key = value` / `key value` config files (kitty, ghostty, foot). Last value wins. */
export function parseConfLines(text, sep = /\s*=\s*|\s+/) {
  const out = {};
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';') || line.startsWith('[')) continue;
    const parts = line.split(sep);
    const key = parts.shift();
    if (key) out[key] = parts.join(' ').replace(/^["']|["']$/g, '').trim();
  }
  return out;
}

/** INI sections: { section: { key: value } }. Used for gtk settings.ini and kdeglobals. */
export function parseIni(text) {
  const out = {};
  let section = '';
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const sec = /^\[(.+)\]$/.exec(line);
    if (sec) {
      section = sec[1];
      continue;
    }
    const kv = /^([^=]+)=(.*)$/.exec(line);
    if (kv) (out[section] ??= {})[kv[1].trim()] = kv[2].trim().replace(/^["']|["']$/g, '');
  }
  return out;
}

/** Strip // and /* *\/ comments (and trailing commas) so JSONC config files parse as JSON. */
export function stripJsonComments(text) {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inString) {
      out += ch;
      if (ch === '\\') out += text[++i] ?? '';
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
    } else out += ch;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}
