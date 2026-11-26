// Argument parsing. Hand-rolled to keep peekfetch dependency-free.

const FLAGS = {
  '-h': 'help', '--help': 'help',
  '-v': 'version', '--version': 'version',
  '--json': 'json',
  '--stdout': 'stdout',
  '--no-logo': 'noLogo',
  '--no-color': 'noColor',
  '--color': 'forceColor',
  '--small': 'small',
  '--bars': 'bars',
  '--list-logos': 'listLogos',
  '--list-modules': 'listModules',
  '--print-config': 'printConfig',
  '--gen-config': 'genConfig',
  '--force': 'force',
  '--timing': 'timing',
  '--no-cache': 'noCache',
};

const OPTIONS = {
  '-l': 'logo', '--logo': 'logo',
  '-m': 'modules', '--modules': 'modules',
  '-c': 'config', '--config': 'config',
  '--logo-colors': 'logoColors',
};

const list = (v) => v.split(',').map((s) => s.trim()).filter(Boolean);
const colorValue = (v) => (/^\d+$/.test(v) ? Number(v) : v);

export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let value;
    const eq = arg.indexOf('=');
    if (arg.startsWith('--') && eq > 0) {
      value = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    if (FLAGS[arg]) {
      if (value !== undefined) throw new Error(`option ${arg} does not take a value`);
      args[FLAGS[arg]] = true;
    } else if (OPTIONS[arg]) {
      value ??= argv[++i];
      if (value === undefined || value === '') throw new Error(`option ${arg} needs a value`);
      args[OPTIONS[arg]] = value;
    } else {
      throw new Error(arg.startsWith('-') ? `unknown option: ${arg}` : `unexpected argument: ${arg}`);
    }
  }
  if (args.modules) args.modules = list(args.modules);
  if (args.logoColors) args.logoColors = list(args.logoColors).map(colorValue);
  return args;
}

export const HELP = `peekfetch - a fast, dependency-free system info tool (a neofetch alternative)

Usage: peekfetch [options]

Display:
  -l, --logo <name|path|none>  Logo to show: a distro name (see --list-logos),
                               a text file with ASCII art, or "none"
      --small                  Use the small logo variant when one exists
      --no-logo                Hide the logo
      --logo-colors <list>     Logo colors, e.g. "4,6" or "#ff8800,fg"
  -m, --modules <list>         Lines to show, comma-separated, e.g. "os,cpu,memory"
      --bars                   Draw usage bars for memory, swap, disk and battery
      --no-color               Disable colors (NO_COLOR is honored too)
      --color                  Force colors even when not writing to a terminal

Output:
      --json                   Print all detected info as JSON
      --stdout                 Plain "Label: value" lines, no logo or colors

Config:
  -c, --config <path>          Use this config file
      --print-config           Print the default config
      --gen-config [--force]   Write the default config to the config path
      --no-cache               Ignore and do not write the cache

Info:
      --list-logos             List available logos
      --list-modules           List available modules
      --timing                 Show how long each module took (on stderr)
  -v, --version                Print the version
  -h, --help                   Show this help

Config file: $XDG_CONFIG_HOME/peekfetch/config.json (override with PEEKFETCH_CONFIG)
`;
