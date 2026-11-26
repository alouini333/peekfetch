# How neofetch works

Notes from taking apart neofetch 7.1.0 (the last release; the project was archived in 2024),
and how each piece maps to peekfetch. Line numbers refer to `/opt/homebrew/Cellar/neofetch/7.1.0/bin/neofetch`.

## The shape of it

neofetch is one Bash script of 10,572 lines. Roughly:

| Lines        | What                                                             |
| ------------ | ---------------------------------------------------------------- |
| 1–900        | The default config, embedded as a heredoc string                 |
| 921–3776     | `get_*` functions, one per info field, each a big `case $os`     |
| 3777–4330    | Color blocks and image backends (w3m, kitty, sixel, …)           |
| 4344–4700    | The rendering engine: `info`, `prin`, colors, helpers            |
| 4742–5280    | `--help` text and argument parsing                               |
| 5286–10520   | `get_distro_ascii`: every logo, in one `case` statement          |
| 10523–10572  | `main`                                                           |

More than half the file is ASCII art.

## Startup

```bash
main() {
    cache_uname          # one `uname -srm`, split into kernel_name/version/machine
    get_os               # map kernel_name -> "macOS" | "Linux" | "BSD" | "Windows" | ...
    eval "$config"       # the default config is a heredoc that gets eval'd
    get_args "$@"        # CLI flags; --config sources a user file (more Bash, eval'd too)
    get_distro           # needed early: it picks the logo
    get_distro_ascii     # sets $ascii_data and the colors c1..c6
    printf '\e[?25l\e[?7l'   # hide cursor, disable line wrap
    print_info           # user-overridable function that calls `info` per line
    dynamic_prompt       # print enough newlines to get below the logo
}
```

The config file is plain Bash that defines `print_info()` and sets variables. That is
flexible (users can run arbitrary code), but it means a config file can do anything.

## Detection: `info` → `get_*` → `prin`

Each config line looks like `info "Memory" memory`. `info()`:

1. calls `get_memory`, which sets a global `$memory`;
2. trims it;
3. calls `prin "Memory" "$memory"`, which prints one line.

Every `get_*` function branches on the OS. For example, memory on macOS (line 2556):

```bash
mem_total="$(($(sysctl -n hw.memsize) / 1024 / 1024))"
mem_wired="$(vm_stat | awk '/ wired/ { print $4 }')"
mem_active="$(vm_stat | awk '/ active/ { printf $3 }')"
mem_compressed="$(vm_stat | awk '/ occupied/ { printf $5 }')"
mem_used="$(((${mem_wired//.} + ${mem_active//.} + ${mem_compressed//.}) * 4 / 1024))"
```

That is four forks of `vm_stat`, plus `awk` each time. The script has 487 `$(…)` command
substitutions, and each one is a fork. This is where neofetch's time goes: it runs every
probe **one after another**, and most probes fork several processes.

### Where each value comes from (macOS)

| Field         | neofetch source                                                    |
| ------------- | ------------------------------------------------------------------ |
| OS            | `sw_vers`, plus a hardcoded codename table                         |
| Host          | `sysctl -n hw.model` (`kextstat` too, to spot Hackintoshes)         |
| Kernel        | `uname -r` (cached at start)                                        |
| Uptime        | `sysctl -n kern.boottime` minus `date +%s`                          |
| Packages      | counts directories in `/opt/homebrew/Cellar/*`, `port installed`    |
| Shell         | `$SHELL`, then `$SHELL --version`                                   |
| Resolution    | `system_profiler SPDisplaysDataType` (slow: ~300 ms)                |
| DE / WM       | hardcoded `Aqua`; `ps -e \| grep` for yabai, Amethyst, …            |
| WM Theme      | `PlistBuddy` on `.GlobalPreferences.plist`: accent color + dark mode |
| Terminal      | `$TERM_PROGRAM`, else walks parent PIDs with `ps -p <pid> -o comm=` |
| Terminal Font | `osascript`: asks Terminal.app / iTerm2 for the font                |
| CPU           | `sysctl -n machdep.cpu.brand_string` and `hw.logicalcpu_max`         |
| GPU           | `system_profiler SPDisplaysDataType` again (cached to disk)          |
| Memory        | `vm_stat` (see above)                                               |

On Linux the same functions read `/etc/os-release`, `/proc/meminfo`, `/proc/cpuinfo`,
`lspci`, `xrandr`, `xprop`, and run each package manager (`dpkg-query`, `pacman -Qq`,
`rpm -qa`, …) to count lines.

## Logos

`get_distro_ascii` is a single `case` statement with about 235 branches:

```bash
case $(trim "$ascii_distro") in
    "Arch"*)
        set_colors 6 6 7 1
        read -rd '' ascii_data <<'EOF'
${c1}                   -`
                  .o+`
...
EOF
    ;;
```

- The branch label is a **Bash glob**, matched case-insensitively (`shopt -s nocasematch`)
  against the distro string. First match wins, so `arch_small` must come before `"Arch"*`.
- `set_colors` takes up to six colors, which become `${c1}`…`${c6}` in the art.
- The art is printed with `printf '%b'`, so `\\` in the source is one backslash on screen.
- Labels are not consistently indented (4, 7, 8 or 16 spaces) and one (Windows 10) is
  continued across two lines with a trailing backslash.

peekfetch does not copy these by hand. `scripts/extract-neofetch-logos.mjs` parses the
`case` statement structurally (a label is whatever follows `case … in` or `;;`), turns
each glob into an anchored regex, decodes the `printf` escapes, and writes
`src/logos/logos.json`: 233 logos.

## Colors

```bash
color() {
    case $1 in
        [0-6])    printf '%b\e[3%sm'   "$reset" "$1" ;;   # reset, then the color
        7 | "fg") printf '\e[37m%b'    "$reset" ;;        # 7 means "default foreground"
        *)        printf '\e[38;5;%bm' "$1" ;;           # 256-color palette
    esac
}
```

Text colors are derived from the logo (`set_text_colors`): the title uses the logo's first
color, labels use its second, and if the second is white (7), labels use the first. Grey (8)
falls back to the default foreground. peekfetch's `textPalette()` applies the same rules in
the same order, so macOS still gets a green title and yellow labels.

## Rendering: the cursor trick

neofetch does not build lines side by side. It:

1. prints the whole logo;
2. moves the cursor back up by the logo height and to column 0: `printf '\e[%sA\e[9999999D' "$lines"`;
3. prints each info line prefixed with `\e[<n>C` (cursor right), where `n = logo width + gap`;
4. disables line wrapping (`\e[?7l`) so long lines do not break the layout;
5. at the end, prints newlines to get below the logo if it is taller than the info.

This looks right in a terminal, but:

- **Piped or captured output is broken**: `neofetch | cat -v` shows the cursor codes
  (`^[[17A^[[9999999D^[[33C…`). Anywhere that doesn't interpret them (an editor, a CI log,
  a chat paste) the info appears below the logo instead of beside it.
- **Long lines are cut off silently** (wrap is disabled, nothing is truncated).
- **If the output is taller than the window**, the cursor can't move up far enough and the
  info overwrites the wrong rows.

peekfetch builds every row as a string (logo line padded to the logo width, then the gap,
then the info line) and truncates to the terminal width with an ellipsis. Output is the same
in a terminal, a pipe or a file. When the terminal is too narrow, it switches to the small
logo, then drops the logo.

## Bugs and staleness found along the way

| Issue | Effect | peekfetch |
| --- | --- | --- |
| Memory multiplies page counts by 4 KiB. Apple Silicon uses 16 KiB pages. | On an M2 with 24 GiB, reports 4.6 GiB used while Activity Monitor shows ~20 GiB. | Reads the page size from `vm_stat`'s header and uses Activity Monitor's formula (app + wired + compressed). |
| macOS codename table stops at `11.0*`. | Every release from 11.1 onward is just "macOS". | Table through macOS 26 Tahoe. Unknown versions show no codename instead of a wrong one. |
| `TERM_PROGRAM` map expects `Terminal.app`; macOS sets `Apple_Terminal`. | Shows `Terminal: Apple_Terminal`. | Maps it to "Apple Terminal" and appends the version. |
| No accent color set is treated as "Blue". | Since Big Sur the default is "Multicolor". | Reports "Multicolor". |
| Shell is always `$SHELL` (the login shell). | Running `fish` from `zsh` still says zsh. | Walks the process tree to the shell that actually launched it. |
| Windows 11 matches no modern logo label. | Falls through to `"Windows"*`, the old four-color flag. | Picks the flat logo on Windows 8+ (build ≥ 9200), and uses the build number (≥ 22000) to say Windows 11. |
| Logo matching uses only the full distro string. | Distros newer than 7.1.0 (Rocky, Alma, …) get Tux. | Falls back through `ID` and `ID_LIKE` from os-release, so Rocky Linux gets the Red Hat logo. |

## How peekfetch is built differently

| | neofetch | peekfetch |
| --- | --- | --- |
| Language | Bash 3.2+ | Node.js ≥ 18.15, zero dependencies |
| Probes | Sequential | All concurrent (`Promise.all`), each with a time budget |
| Shared probes | Re-run per field (`ps`, `vm_stat`, `system_profiler`) | Memoized per run (`ctx.once`) |
| Slow, static facts | GPU cached | Mac model name cached; GPU via `ioreg` (~30 ms) instead of `system_profiler` |
| Packages | Spawns each package manager | Reads dpkg/pacman/apk/brew databases from disk; spawns only rpm/xbps/nix |
| Layout | Cursor movement | Row composition, width-aware truncation |
| Config | Bash file, `eval`'d | JSON (comments allowed), no code execution |
| Output | Terminal, `--stdout` | Terminal, `--stdout`, `--json` |
| Tests | None | Parsers and renderer tested against fixtures |

Typical wall time on an M2 MacBook Air: neofetch ~0.6 s, peekfetch ~0.25 s with every module
(bound by the one `system_profiler` call for display resolution), ~0.1 s without resolution.
