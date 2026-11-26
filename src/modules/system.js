import os from 'node:os';
import { run, readText } from '../exec.js';
import { parseSwVers, macosCodename } from '../parsers.js';
import { formatUptime } from '../format.js';

/**
 * Who are we running on? Returns the display string plus the names used to pick a logo,
 * in priority order (neofetch matches its logo `case` against the distro string the same way).
 */
export function distro(ctx) {
  return ctx.once('distro', async () => {
    const arch = os.machine?.() ?? os.arch();
    switch (ctx.platform) {
      case 'darwin': {
        const v = parseSwVers(await run('sw_vers'));
        const name = v.name ?? 'macOS';
        const codename = macosCodename(v.version);
        const text = [name, codename, v.version, v.build && `(${v.build})`, arch].filter(Boolean).join(' ');
        return { text, logoNames: ['macOS', 'Darwin'], data: { name, codename, version: v.version, build: v.build, arch } };
      }
      case 'linux':
      case 'android': {
        if (ctx.platform === 'android' || ctx.env.TERMUX_VERSION) {
          const version = (await run('getprop', ['ro.build.version.release']))?.trim();
          return { text: `Android ${version ?? ''} ${arch}`.replace(/\s+/g, ' '), logoNames: ['Android'], data: { name: 'Android', version, arch } };
        }
        const rel = (await ctx.osRelease()) ?? {};
        const name = rel.PRETTY_NAME ?? rel.DISTRIB_DESCRIPTION ?? [rel.NAME ?? rel.DISTRIB_ID, rel.VERSION_ID ?? rel.DISTRIB_RELEASE].filter(Boolean).join(' ');
        const wsl = /microsoft/i.test(os.release()) || ctx.env.WSL_DISTRO_NAME;
        const text = `${name || 'Linux'} ${arch}${wsl ? ' (WSL)' : ''}`;
        const logoNames = [rel.NAME, rel.DISTRIB_ID, rel.ID, ...(rel.ID_LIKE ?? '').split(/\s+/), 'Linux'].filter(Boolean);
        return { text, logoNames, data: { name: rel.NAME ?? null, id: rel.ID ?? null, version: rel.VERSION_ID ?? null, arch, wsl: Boolean(wsl) } };
      }
      case 'win32': {
        let name = os.version?.() ?? 'Windows';
        const build = Number(os.release().split('.')[2] ?? 0);
        // Windows 11 still reports "Windows 10" in its product name; the build number tells them apart.
        if (build >= 22000) name = name.replace('Windows 10', 'Windows 11');
        // neofetch's "Windows"* glob is the old 4-color flag; Windows 8+ (build 9200) gets the flat logo.
        const logoNames = build >= 9200 ? ['windows10', 'Windows'] : ['Windows'];
        return { text: `${name} ${arch}`, logoNames, data: { name, build, arch } };
      }
      default: {
        const name = os.type();
        return { text: `${name} ${os.release()} ${arch}`, logoNames: [name, 'BSD'], data: { name, version: os.release(), arch } };
      }
    }
  });
}

const JUNK_DMI = /^(To be filled by O\.E\.M\.|To Be Filled By O\.E\.M\.|OEM|O\.E\.M\.|Not Applicable|System Product Name|System Version|Undefined|Default string|Not Specified|Type1ProductConfigId|INVALID|All Series|None)$/i;

export default [
  {
    key: 'title',
    label: null,
    async get(ctx) {
      let user;
      try {
        user = os.userInfo().username;
      } catch {
        user = ctx.env.USER ?? ctx.env.USERNAME ?? 'user';
      }
      const host = os.hostname().split('.')[0];
      return { text: `${user}@${host}`, data: { user, host } };
    },
  },
  {
    key: 'os',
    label: 'OS',
    get: (ctx) => distro(ctx),
  },
  {
    key: 'host',
    label: 'Host',
    async get(ctx) {
      if (ctx.platform === 'darwin') {
        const model = (await run('sysctl', ['-n', 'hw.model']))?.trim();
        if (!model) return null;
        // The marketing name ("MacBook Air") only comes from system_profiler (~250 ms).
        // Hardware does not change, so cache it per model identifier.
        const marketing = await ctx.cache.remember(`mac-name:${model}`, async () => {
          const json = await run('system_profiler', ['SPHardwareDataType', '-json'], { timeout: 5000 });
          try {
            return JSON.parse(json).SPHardwareDataType[0].machine_name ?? null;
          } catch {
            return null;
          }
        });
        return { text: marketing ? `${marketing} (${model})` : model, data: { name: marketing, model } };
      }
      if (ctx.platform === 'linux') {
        if (ctx.env.WSL_DISTRO_NAME || /microsoft/i.test(os.release())) return 'Windows Subsystem for Linux';
        const dt = (await readText('/sys/firmware/devicetree/base/model'))?.replace(/\0/g, '').trim();
        if (dt) return dt;
        const read = async (f) => {
          const v = (await readText(`/sys/devices/virtual/dmi/id/${f}`))?.trim();
          return v && !JUNK_DMI.test(v) ? v : null;
        };
        const [name, version, board, vendor] = await Promise.all(['product_name', 'product_version', 'board_name', 'board_vendor'].map(read));
        if (name) return [name, version].filter(Boolean).join(' ');
        return [vendor, board].filter(Boolean).join(' ') || null;
      }
      if (ctx.platform === 'win32') {
        const cs = (await ctx.windowsInfo())?.cs;
        return cs ? `${cs.Manufacturer ?? ''} ${cs.Model ?? ''}`.trim() : null;
      }
      return null;
    },
  },
  {
    key: 'kernel',
    label: 'Kernel',
    get: (ctx) => (ctx.platform === 'win32' ? os.release() : `${os.type()} ${os.release()}`),
  },
  {
    key: 'uptime',
    label: 'Uptime',
    get() {
      const seconds = Math.floor(os.uptime());
      return { text: formatUptime(seconds), data: { seconds } };
    },
  },
  {
    key: 'locale',
    label: 'Locale',
    get(ctx) {
      return ctx.env.LC_ALL || ctx.env.LC_MESSAGES || ctx.env.LANG || Intl.DateTimeFormat().resolvedOptions().locale || null;
    },
  },
];
