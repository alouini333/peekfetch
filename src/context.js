// The detection context: shared, memoized probes that several modules need.
// neofetch re-runs things like `ps` and `system_profiler` per function; here each runs once.

import os from 'node:os';
import { readdir, readlink } from 'node:fs/promises';
import { basename } from 'node:path';
import { run, readText } from './exec.js';
import { parseOsRelease, parsePs, parseProcStat, parseSystemProfilerDisplays } from './parsers.js';

export function createContext({ config, cache, platform = process.platform, env = process.env }) {
  const memo = new Map();
  const once = (key, fn) => {
    if (!memo.has(key)) memo.set(key, Promise.resolve().then(fn).catch(() => null));
    return memo.get(key);
  };

  const ctx = {
    platform,
    env,
    config,
    cache,
    home: os.homedir(),
    once,

    osRelease: () =>
      once('os-release', async () => {
        for (const file of ['/etc/os-release', '/usr/lib/os-release', '/etc/lsb-release']) {
          const text = await readText(file);
          if (text) return parseOsRelease(text);
        }
        return null;
      }),

    /** Every process as Map(pid -> { ppid, name, path }). Used for WM detection on macOS/BSD. */
    processes: () =>
      once('processes', async () => {
        if (platform === 'linux' || platform === 'android') {
          const map = new Map();
          const pids = (await readdir('/proc').catch(() => [])).filter((p) => /^\d+$/.test(p));
          await Promise.all(
            pids.map(async (pid) => {
              const info = parseProcStat(await readText(`/proc/${pid}/stat`));
              if (info) map.set(Number(pid), { ...info, path: info.name });
            }),
          );
          return map;
        }
        if (platform === 'win32') {
          const cim = await ctx.windowsInfo();
          const map = new Map();
          for (const [pid, [ppid, name]] of Object.entries(cim?.proc ?? {})) {
            map.set(Number(pid), { ppid: Number(ppid), name: String(name).replace(/\.exe$/i, ''), path: name });
          }
          return map;
        }
        return parsePs(await run('ps', ['-A', '-o', 'pid=,ppid=,comm=']));
      }),

    /** Our ancestor processes, nearest first. Used to find the shell and the terminal. */
    ancestors: () =>
      once('ancestors', async () => {
        const chain = [];
        let pid = process.ppid;
        if (platform === 'linux' || platform === 'android') {
          // pid 1 is included: in a container it is often the shell itself.
          for (let depth = 0; pid >= 1 && depth < 32; depth++) {
            const stat = parseProcStat(await readText(`/proc/${pid}/stat`));
            if (!stat) break;
            const exe = await readlink(`/proc/${pid}/exe`).catch(() => null);
            // comm is truncated to 15 chars; the exe name fixes that, but not for
            // multi-call binaries (busybox), where comm is the applet name we want.
            const exeName = exe ? basename(exe) : null;
            const name = stat.name.length >= 15 && exeName?.startsWith(stat.name) ? exeName : stat.name;
            chain.push({ pid, name, path: exe });
            if (pid === 1) break;
            pid = stat.ppid;
          }
          return chain;
        }
        const procs = await ctx.processes();
        for (let depth = 0; procs && pid > 1 && depth < 32; depth++) {
          const p = procs.get(pid);
          if (!p) break;
          chain.push({ pid, name: p.name, path: p.path });
          pid = p.ppid;
        }
        return chain;
      }),

    /** macOS display + GPU info. system_profiler is the slowest probe (~300 ms), so it is shared. */
    darwinDisplays: () =>
      once('darwin-displays', async () => parseSystemProfilerDisplays(await run('system_profiler', ['SPDisplaysDataType', '-json'], { timeout: 5000 }))),

    /** Windows: one PowerShell call that gathers everything we need from CIM. */
    windowsInfo: () =>
      once('windows-cim', async () => {
        const script = [
          "$ErrorActionPreference='SilentlyContinue'",
          '$o=@{}',
          '$o.cs=Get-CimInstance Win32_ComputerSystem|Select-Object Manufacturer,Model',
          '$o.os=Get-CimInstance Win32_OperatingSystem|Select-Object Caption,Version,OSArchitecture',
          '$o.gpu=@(Get-CimInstance Win32_VideoController|Select-Object Name,CurrentHorizontalResolution,CurrentVerticalResolution,CurrentRefreshRate)',
          '$o.bat=@(Get-CimInstance Win32_Battery|Select-Object EstimatedChargeRemaining,BatteryStatus)',
          '$p=@{};Get-CimInstance Win32_Process|ForEach-Object{$p[[string]$_.ProcessId]=@($_.ParentProcessId,$_.Name)}',
          '$o.proc=$p',
          '$o|ConvertTo-Json -Depth 4 -Compress',
        ].join(';');
        const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 8000, env: process.env });
        return out ? JSON.parse(out) : null;
      }),
  };
  return ctx;
}
