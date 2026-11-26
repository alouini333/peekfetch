import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from '../src/cli.js';
import { main } from '../src/index.js';
import { normalizeResult } from '../src/modules/index.js';
import { stripAnsi, visibleWidth } from '../src/ansi.js';

/** A fake stream that collects output. */
function sink({ isTTY = false, columns } = {}) {
  let data = '';
  return { isTTY, columns, write: (s) => ((data += s), true), get text() { return data; } };
}

async function runMain(argv, { env = {}, stdout = sink() } = {}) {
  const stderr = sink();
  const code = await main(argv, { stdout, stderr, env: { PATH: process.env.PATH, HOME: process.env.HOME, NO_COLOR: '1', ...env } });
  return { code, out: stdout.text, err: stderr.text };
}

test('parseArgs: flags, values, = syntax and lists', () => {
  assert.deepEqual(parseArgs(['--json', '-m', 'os, cpu', '--logo=arch', '--logo-colors', '4,#ff0000,fg']), {
    json: true, modules: ['os', 'cpu'], logo: 'arch', logoColors: [4, '#ff0000', 'fg'],
  });
  assert.throws(() => parseArgs(['--nope']), /unknown option/);
  assert.throws(() => parseArgs(['stray']), /unexpected argument/);
  assert.throws(() => parseArgs(['--logo']), /needs a value/);
  assert.throws(() => parseArgs(['--json=1']), /does not take a value/);
});

test('normalizeResult handles every return shape', () => {
  const mod = { label: 'X' };
  assert.deepEqual(normalizeResult(mod, null).entries, []);
  assert.deepEqual(normalizeResult(mod, 'v').entries, [{ label: 'X', text: 'v' }]);
  assert.deepEqual(normalizeResult(mod, ['a', 'b']).entries.map((e) => e.text), ['a', 'b']);
  assert.deepEqual(normalizeResult(mod, [{ label: 'Y', text: 't', data: 1 }]), { entries: [{ label: 'Y', text: 't' }], data: 1 });
  assert.deepEqual(normalizeResult(mod, { text: 't', data: { n: 1 } }), { entries: [{ label: 'X', text: 't' }], data: { n: 1 } });
});

test('main --json emits parseable JSON for the requested modules', async () => {
  const { code, out } = await runMain(['--json', '-m', 'title,os,kernel,uptime,memory,separator']);
  assert.equal(code, 0);
  const data = JSON.parse(out);
  assert.deepEqual(Object.keys(data), ['title', 'os', 'kernel', 'uptime', 'memory'], 'layout modules are skipped');
  assert.ok(data.uptime.seconds >= 0);
  assert.ok(data.memory.total > data.memory.used);
});

test('main --stdout is plain text, no logo', async () => {
  const { code, out } = await runMain(['--stdout', '-m', 'title,separator,kernel,uptime'], { env: { FORCE_COLOR: '1' } });
  assert.equal(code, 0);
  assert.ok(!out.includes('\x1b'), 'never colored');
  const lines = out.trimEnd().split('\n');
  assert.equal(lines.length, 4);
  assert.match(lines[2], /^Kernel: /);
});

test('main: narrow terminals drop the logo instead of wrapping', async () => {
  const stdout = sink({ isTTY: true, columns: 40 });
  const { code } = await runMain(['-m', 'title,os,kernel', '--logo', 'arch'], { stdout });
  assert.equal(code, 0);
  for (const line of stdout.text.split('\n')) assert.ok(visibleWidth(line) <= 40, `too wide: ${stripAnsi(line)}`);
});

test('main: config file (JSONC) is honored, CLI flags win', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'peekfetch-'));
  const file = join(dir, 'config.json');
  writeFileSync(file, '{\n // my config\n "modules": ["kernel"],\n "labels": { "kernel": "Core" },\n "logo": "none",\n}');
  try {
    let r = await runMain([], { env: { PEEKFETCH_CONFIG: file } });
    assert.match(r.out, /^Core: /);
    r = await runMain(['-m', 'uptime'], { env: { PEEKFETCH_CONFIG: file } });
    assert.match(r.out, /^Uptime: /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('main: --gen-config writes defaults and refuses to overwrite', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'peekfetch-'));
  const file = join(dir, 'sub', 'config.json');
  try {
    assert.equal((await runMain(['--gen-config'], { env: { PEEKFETCH_CONFIG: file } })).code, 0);
    assert.ok(JSON.parse(readFileSync(file, 'utf8')).modules.includes('os'));
    const again = await runMain(['--gen-config'], { env: { PEEKFETCH_CONFIG: file } });
    assert.equal(again.code, 1);
    assert.match(again.err, /already exists/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('main: errors exit non-zero with a hint', async () => {
  assert.equal((await runMain(['--bogus'])).code, 2);
  const r = await runMain(['-m', 'os,nope']);
  assert.equal(r.code, 2);
  assert.match(r.err, /unknown module\(s\): nope/);
  const bad = await runMain(['-c', '/definitely/missing.json']);
  assert.equal(bad.code, 1);
});

test('main: --help, --version, --list-*', async () => {
  assert.match((await runMain(['--help'])).out, /Usage: peekfetch/);
  assert.match((await runMain(['-v'])).out, /^peekfetch \d+\.\d+\.\d+/);
  assert.ok((await runMain(['--list-logos'])).out.split('\n').length > 200);
  assert.match((await runMain(['--list-modules'])).out, /^title$/m);
});
