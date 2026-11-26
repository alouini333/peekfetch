import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseOsRelease, parseSwVers, macosCodename, parseVmStat, macMemoryUsed, parseMeminfo, linuxMemory,
  parseSwapUsage, parsePmset, parseLspci, parseXrandr, parseSystemProfilerDisplays, parseIoregGpu, parsePs,
  parseProcStat, parseShellVersion, parseCpuinfoModel, parseConfLines, parseIni, stripJsonComments,
} from '../src/parsers.js';

const VM_STAT_APPLE_SILICON = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                     4916.
Pages active:                                 389988.
Pages inactive:                               388696.
Pages speculative:                               346.
Pages throttled:                                   0.
Pages wired down:                             181776.
Pages purgeable:                                   6.
"Translation faults":                     2516336932.
File-backed pages:                            217063.
Anonymous pages:                              561967.
Pages stored in compressor:                  1151732.
Pages occupied by compressor:                 569639.
`;

test('vm_stat: reads the real page size instead of assuming 4 KiB', () => {
  const vm = parseVmStat(VM_STAT_APPLE_SILICON);
  assert.equal(vm.pageSize, 16384);
  assert.equal(vm.pages['Pages wired down'], 181776);
  assert.equal(vm.pages['Translation faults'], 2516336932);
});

test('vm_stat: used memory matches Activity Monitor (app + wired + compressed)', () => {
  const used = macMemoryUsed(parseVmStat(VM_STAT_APPLE_SILICON));
  // (anonymous - purgeable + wired + compressor) * 16 KiB
  assert.equal(used, (561967 - 6 + 181776 + 569639) * 16384);

  // neofetch's formula: (wired + active + compressed) * 4 KiB. On 16 KiB pages it is far too low.
  const neofetchMiB = ((181776 + 389988 + 569639) * 4) / 1024;
  assert.ok(used / 1024 ** 2 > neofetchMiB * 4, 'neofetch under-reports by more than 4x here');
});

test('vm_stat: Intel Macs (4 KiB pages, no "Anonymous pages" line) fall back to active+inactive', () => {
  const text = `Mach Virtual Memory Statistics: (page size of 4096 bytes)
Pages active: 100.
Pages inactive: 50.
Pages speculative: 10.
Pages wired down: 20.
Pages purgeable: 5.
File-backed pages: 30.
Pages occupied by compressor: 15.`;
  assert.equal(macMemoryUsed(parseVmStat(text)), (100 + 50 + 10 - 30 - 5 + 20 + 15) * 4096);
});

test('meminfo: used = MemTotal - MemAvailable, in bytes', () => {
  const m = parseMeminfo('MemTotal:       16000000 kB\nMemFree:         2000000 kB\nMemAvailable:    9000000 kB\nSwapTotal: 0 kB\nActive(anon):  100 kB\n');
  assert.equal(m.MemTotal, 16000000 * 1024);
  assert.equal(m['Active(anon)'], 100 * 1024);
  assert.deepEqual(linuxMemory(m), { total: 16000000 * 1024, used: 7000000 * 1024 });
});

test('meminfo: old kernels without MemAvailable use the free+buffers+cached estimate', () => {
  const m = parseMeminfo('MemTotal: 1000 kB\nMemFree: 100 kB\nBuffers: 50 kB\nCached: 200 kB\nSReclaimable: 50 kB\nShmem: 20 kB\n');
  assert.equal(linuxMemory(m).used, (1000 - (100 + 50 + 200 + 50 - 20)) * 1024);
  assert.equal(linuxMemory({}), null);
});

test('os-release: quotes, escapes and comments', () => {
  const r = parseOsRelease('# comment\nNAME="Arch Linux"\nID=arch\nPRETTY_NAME=\'Pop!_OS 22.04\'\nVERSION="1 \\"quoted\\""\n');
  assert.equal(r.NAME, 'Arch Linux');
  assert.equal(r.ID, 'arch');
  assert.equal(r.PRETTY_NAME, 'Pop!_OS 22.04');
  assert.equal(r.VERSION, '1 "quoted"');
});

test('sw_vers and macOS codenames', () => {
  assert.deepEqual(parseSwVers('ProductName:\t\tmacOS\nProductVersion:\t\t15.1\nBuildVersion:\t\t24B83\n'), { name: 'macOS', version: '15.1', build: '24B83' });
  assert.equal(macosCodename('15.1'), 'Sequoia');
  assert.equal(macosCodename('26.0.1'), 'Tahoe');
  assert.equal(macosCodename('10.15.7'), 'Catalina');
  assert.equal(macosCodename('10.1'), null, '10.1 must not match 10.15');
  assert.equal(macosCodename('99.0'), null);
});

test('swap usage (macOS sysctl)', () => {
  assert.deepEqual(parseSwapUsage('total = 2048.00M  used = 1024.00M  free = 1024.00M  (encrypted)'), { total: 2048 * 1024 ** 2, used: 1024 * 1024 ** 2 });
  assert.equal(parseSwapUsage('garbage'), null);
});

test('pmset battery states', () => {
  assert.deepEqual(parsePmset("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t29%; discharging; 0:54 remaining present: true"), {
    percent: 29, state: 'discharging', remaining: '0:54',
  });
  assert.deepEqual(parsePmset(" -InternalBattery-0 (id=1)\t100%; charged; 0:00 remaining present: true"), { percent: 100, state: 'charged', remaining: '0:00' });
  assert.equal(parsePmset("Now drawing from 'AC Power'"), null, 'desktops have no battery line');
});

test('lspci -mm display controllers', () => {
  const out = parseLspci(
    '00:02.0 "VGA compatible controller" "Intel Corporation" "Alder Lake-P GT2 [Iris Xe Graphics]" -r0c "Lenovo" "Device 3b2f"\n' +
      '01:00.0 "3D controller" "NVIDIA Corporation" "GA107M [GeForce RTX 3050 Mobile]" -ra1 "Lenovo" "Device 3b2f"\n' +
      '00:1f.3 "Audio device" "Intel Corporation" "Alder Lake PCH-P High Definition Audio Controller" -r01 "Lenovo" "Device 3b2f"\n',
  );
  assert.equal(out.length, 2);
  assert.deepEqual(out[1], { vendor: 'NVIDIA Corporation', device: 'GA107M [GeForce RTX 3050 Mobile]' });
});

test('xrandr active modes', () => {
  const out = parseXrandr('HDMI-1 connected primary 2560x1440+0+0\n   2560x1440     59.95*+  74.97\n   1920x1080     60.00\neDP-1 connected 1920x1080+2560+0\n   1920x1080     60.01*+\n');
  assert.deepEqual(out, ['2560x1440 @ 60Hz', '1920x1080 @ 60Hz']);
});

test('system_profiler displays JSON', () => {
  const json = JSON.stringify({
    SPDisplaysDataType: [{
      sppci_model: 'Apple M2', sppci_cores: '10',
      spdisplays_ndrvs: [
        { _name: 'Color LCD', _spdisplays_resolution: '1710 x 1107 @ 60.00Hz', _spdisplays_pixels: '3420 x 2214', spdisplays_main: 'spdisplays_yes' },
        { _name: 'DELL', _spdisplays_pixels: '3840 x 2160' },
      ],
    }],
  });
  const { gpus, displays } = parseSystemProfilerDisplays(json);
  assert.deepEqual(gpus, [{ name: 'Apple M2', cores: 10 }]);
  assert.deepEqual(displays.map((d) => [d.width, d.height, d.refresh]), [[1710, 1107, 60], [3840, 2160, null]]);
  assert.deepEqual(parseSystemProfilerDisplays('not json'), { gpus: [], displays: [] });
});

test('ioreg GPU blocks', () => {
  const text = '+-o AGXAcceleratorG14G  <class AGXAcceleratorG14G>\n    {\n      "model" = "Apple M2"\n      "gpu-core-count" = 10\n    }\n';
  assert.deepEqual(parseIoregGpu(text), [{ name: 'Apple M2', cores: 10 }]);
});

test('ps listing: login shells have a leading dash', () => {
  const map = parsePs('    1     0 /sbin/launchd\n  465   400 /System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal\n 4580   465 -zsh\n');
  assert.deepEqual(map.get(4580), { ppid: 465, path: 'zsh', name: 'zsh' });
  assert.equal(map.get(465).name, 'Terminal');
});

test('/proc/<pid>/stat with spaces and parens in the command name', () => {
  assert.deepEqual(parseProcStat('1234 (tmux: server (1)) S 1 1234 1234 0 -1'), { name: 'tmux: server (1)', ppid: 1 });
  assert.equal(parseProcStat(''), null);
});

test('shell versions', () => {
  assert.equal(parseShellVersion('bash', 'GNU bash, version 5.2.21(1)-release (aarch64-unknown-linux-gnu)'), '5.2.21');
  assert.equal(parseShellVersion('zsh', 'zsh 5.9 (arm64-apple-darwin24.0)'), '5.9');
  assert.equal(parseShellVersion('fish', 'fish, version 3.7.1'), '3.7.1');
  assert.equal(parseShellVersion('pwsh', 'PowerShell 7.4.6'), '7.4.6');
  assert.equal(parseShellVersion('nu', '0.99.1'), '0.99.1');
  assert.equal(parseShellVersion('zsh', ''), null);
});

test('cpuinfo model: x86, ARM boards, and the "processor : 0" trap', () => {
  assert.equal(parseCpuinfoModel('processor\t: 0\nvendor_id\t: GenuineIntel\nmodel name\t: Intel(R) Core(TM) i7-8550U CPU @ 1.80GHz\n'), 'Intel(R) Core(TM) i7-8550U CPU @ 1.80GHz');
  assert.equal(parseCpuinfoModel('processor\t: 0\nCPU implementer\t: 0x41\nCPU part\t: 0xd08\n'), 'ARM Cortex-A72');
  assert.equal(parseCpuinfoModel('processor\t: 0\nCPU implementer\t: 0x61\nCPU part\t: 0x000\n'), 'Apple');
  assert.equal(parseCpuinfoModel('processor\t: 0\nBogoMIPS\t: 48.00\n'), null);
});

test('conf, ini and JSONC parsing', () => {
  assert.deepEqual(parseConfLines('# kitty\nfont_family      JetBrains Mono\nfont_size 13.0\n', /\s+/), { font_family: 'JetBrains Mono', font_size: '13.0' });
  assert.deepEqual(parseConfLines('font-family = "Fira Code"\nfont-size = 14\n'), { 'font-family': 'Fira Code', 'font-size': '14' });
  assert.equal(parseIni('[Settings]\ngtk-theme-name=Adwaita-dark\n').Settings['gtk-theme-name'], 'Adwaita-dark');
  const jsonc = '{\n  // comment\n  "url": "http://x.y", /* block */\n  "list": [1, 2,],\n}';
  assert.deepEqual(JSON.parse(stripJsonComments(jsonc)), { url: 'http://x.y', list: [1, 2] });
});
