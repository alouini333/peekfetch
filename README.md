# peekfetch

A fast, dependency-free system info tool for your terminal. It's a neofetch alternative that
runs every probe concurrently, so it is about 2.5× faster on macOS, and it fixes several of
neofetch's wrong readings along the way.

```
                    'c.          amine@macbook
                 ,xNMM.          -------------
               .OMMMMo           OS: macOS Tahoe 26.1 (25B78) arm64
               OMMM0,            Host: MacBook Air (Mac14,15)
     .;loddo:' loolloddol;.      Kernel: Darwin 25.1.0
   cKMMMMMMMMMMNWMMMMMMMMMM0:    Uptime: 3 days, 8 hours, 21 mins
 .KMMMMMMMMMMMMMMMMMMMMMMMWd.    Packages: 157 (brew), 2 (brew-cask)
 XMMMMMMMMMMMMMMMMMMMMMMMX.      Shell: zsh 5.9
;MMMMMMMMMMMMMMMMMMMMMMMM:       Resolution: 1710x1107 @ 60Hz
:MMMMMMMMMMMMMMMMMMMMMMMM:       DE: Aqua
.MMMMMMMMMMMMMMMMMMMMMMMMX.      WM: Quartz Compositor
 kMMMMMMMMMMMMMMMMMMMMMMMMWd.    Theme: Multicolor (Light)
 .XMMMMMMMMMMMMMMMMMMMMMMMMMMk   Terminal: Apple Terminal 455.1
  .XMMMMMMMMMMMMMMMMMMMMMMMMK.   Terminal Font: SFMonoTerminal-Regular 12
    kMMMMMMMMMMMMMMMMMMMMMMd     GPU: Apple M2 (10 cores)
     ;KMMMMMMMWXXWMMMMMMMk.      CPU: Apple M2 (8) [4P + 4E]
       .cooc,.    .,coo:.        Memory: 19.67 GiB / 24.00 GiB (82%)
                                 Swap: 1.02 GiB / 2.00 GiB (51%)
                                 Disk (/): 372.08 GiB / 460.43 GiB (81%)
                                 Battery: 85% (charging)
                                 Locale: en_US.UTF-8
```

## Install

```sh
# npm (any OS with Node.js 18.15+)
npm install -g peekfetch

# or run it without installing
npx peekfetch

# Homebrew (macOS, Linux)
brew install alouini333/tap/peekfetch
```

## Why another fetch tool?

neofetch was archived in 2024. It is a single 10,500-line Bash script that runs about 490
subshells one after another. peekfetch started as a reverse-engineering exercise: read
neofetch, document how it works ([docs/HOW-NEOFETCH-WORKS.md](docs/HOW-NEOFETCH-WORKS.md)),
then rebuild it properly.

| | neofetch | peekfetch |
| --- | --- | --- |
| Speed (M2 MacBook Air, all modules) | ~0.6 s | ~0.25 s |
| Probes | sequential | concurrent, each with a time budget |
| Memory on Apple Silicon | wrong: assumes 4 KiB pages, under-reports ~4× | Activity Monitor's numbers |
| Output in pipes and files | cursor escape codes | the same text you see in the terminal |
| Narrow terminals | lines cut off | small logo, then no logo, then `…` truncation |
| Machine-readable output | no | `--json` |
| Config | Bash, `eval`'d | JSON (comments allowed) |
| Logos | 230+ | the same 230+, extracted from neofetch |
| Dependencies | Bash + coreutils | Node.js, nothing else |

## Usage

```sh
peekfetch                         # the full picture
peekfetch --logo arch --small     # any of the 230+ logos, small variant if there is one
peekfetch -m os,cpu,memory        # only these lines
peekfetch --bars                  # usage bars for memory, swap, disk, battery
peekfetch --json | jq .memory     # structured output for scripts
peekfetch --stdout                # plain "Label: value" lines (neofetch compatible)
peekfetch --timing                # see which probe is slow
```

| Option | |
| --- | --- |
| `-l, --logo <name\|path\|none>` | Distro logo (see `--list-logos`), a text file with ASCII art, or `none` |
| `--small` | Small logo variant when one exists |
| `--no-logo` | Hide the logo |
| `--logo-colors <list>` | Override logo colors: `4,6`, `208,fg`, `#ff8800` |
| `-m, --modules <list>` | Comma-separated lines to show, in order |
| `--bars` | Usage bars |
| `--no-color` / `--color` | Turn colors off / force them on (`NO_COLOR` and `FORCE_COLOR` work too) |
| `--json` | All detected info as JSON |
| `--stdout` | Plain text, no logo, no colors |
| `-c, --config <path>` | Use a specific config file |
| `--print-config`, `--gen-config` | Print / write the default config |
| `--no-cache` | Skip the cache (`~/Library/Caches/peekfetch`, `~/.cache/peekfetch`) |
| `--list-logos`, `--list-modules` | What's available |
| `--timing` | Per-module timings on stderr |

### Modules

`title` `separator` `os` `host` `kernel` `uptime` `packages` `shell` `resolution` `de` `wm`
`theme` `icons` `terminal` `font` `cpu` `gpu` `memory` `swap` `disk` `battery` `ip` `locale`
`break` `colors`

Modules that find nothing (no battery on a desktop, no swap, …) are skipped. `ip` is off by
default, so screenshots don't leak your local address.

## Configuration

`peekfetch --gen-config` writes the defaults to `~/.config/peekfetch/config.json`
(`%APPDATA%\peekfetch\config.json` on Windows; `PEEKFETCH_CONFIG` overrides the path).
Comments and trailing commas are fine.

```jsonc
{
  "modules": ["title", "separator", "os", "host", "kernel", "uptime", "packages", "shell",
              "terminal", "gpu", "cpu", "memory", "disk", "break", "colors"],
  "logo": "auto",            // or "arch", "ubuntu_small", "/path/to/art.txt", "none"
  "smallLogo": false,
  "logoColors": null,        // e.g. [4, 6]. 0-255, "fg", or "#rrggbb"
  "textColors": null,        // e.g. { "title": 4, "label": 6, "info": "fg" }
  "labels": { "memory": "RAM" },
  "gap": 3,
  "separator": ":",
  "underline": "-",
  "bars": false,
  "barWidth": 12,
  "disks": ["/", "/home"],   // null = "/" (or the system drive on Windows)
  "bold": true,
  "timeout": 2500            // ms per module; slow probes are dropped, not waited for
}
```

Custom ASCII art works the neofetch way: put `${c1}`…`${c6}` where colors should change.

## Platform support

| | |
| --- | --- |
| macOS | Full. Tested on Apple Silicon. |
| Linux | Full. Tested in Debian, Ubuntu, Fedora, Arch and Alpine containers. DE/WM detection covers X11 and Wayland but has not been tested on a desktop yet. |
| Windows | Core modules (OS, host, CPU, GPU, memory, disk, battery, shell, terminal). Runs in CI. |
| FreeBSD and other BSDs | Basic (OS, kernel, CPU, memory, disk, packages via `pkg`). Untested. |

A few deliberate differences from neofetch:

- **Disk on macOS** reports the APFS container, which is what Finder shows. `df /` shows only
  the sealed system volume (~13 GiB).
- **Shell** is the shell that launched peekfetch, not `$SHELL`.
- **Kernel** includes the kernel name (`Darwin 25.1.0`, `Linux 6.8.0-45-generic`).

## Development

```sh
npm test                                         # node:test, no dependencies
node bin/peekfetch.js --timing                   # run from the checkout
npm run logos -- /path/to/neofetch               # regenerate src/logos/logos.json
```

The code is small and split by concern:

```
src/
  index.js        main(): parse args, load config, run modules concurrently, render
  context.js      memoized shared probes (process tree, os-release, system_profiler)
  modules/        one file per area: system, packages, terminal, desktop, hardware
  parsers.js      pure parsers for vm_stat, /proc/meminfo, lspci, xrandr, … (unit tested)
  render.js       logo coloring, info lines, side-by-side layout
  logos/          logos.json (extracted from neofetch) and the matcher
```

Adding a module means adding `{ key, label, get(ctx) }` to one of the files in `src/modules/`.
`get` returns a string, an array of strings, or `{ text, data }`, where `data` is what `--json`
prints.

## Credits

The ASCII logos come from [neofetch](https://github.com/dylanaraps/neofetch) by Dylan Araps,
used under the MIT license (see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).

## License

MIT
