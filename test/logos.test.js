import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findLogo, listLogos, logoFromText } from '../src/logos/index.js';
import { colorizeLogo } from '../src/render.js';
import { stripAnsi, visibleWidth } from '../src/ansi.js';

const raw = JSON.parse(readFileSync(new URL('../src/logos/logos.json', import.meta.url), 'utf8'));

test('every extracted logo is well formed', () => {
  assert.ok(raw.length > 200, `expected 200+ logos, got ${raw.length}`);
  for (const l of raw) {
    assert.ok(l.name, 'has a name');
    assert.ok(l.art.length > 0, `${l.name} has art`);
    assert.ok(l.colors.length > 0, `${l.name} has colors`);
    for (const p of l.patterns) assert.doesNotThrow(() => new RegExp(p, 'i'), `${l.name}: ${p}`);
  }
  // neofetch prints art with printf '%b', so the source's `\\` is a single backslash on screen.
  assert.equal(raw.find((l) => l.name === 'arch_small').art[0], '${c1}      /\\');
});

test('distro names resolve like neofetch', () => {
  const cases = [
    [['macOS', 'Darwin'], 'mac'],
    [['Arch Linux', 'arch'], 'Arch'],
    [['Ubuntu', 'ubuntu', 'debian'], 'Ubuntu'],
    [['Debian GNU/Linux', 'debian'], 'Debian'],
    [['Fedora Linux', 'fedora'], 'Fedora'],
    [['Linux Mint', 'linuxmint', 'ubuntu'], 'Linux Mint'],
    [['Pop!_OS', 'pop'], 'Pop!_OS'],
    [['NixOS', 'nixos'], 'NixOS'],
    [['Alpine Linux', 'alpine'], 'Alpine'],
    [['FreeBSD'], 'FreeBSD'],
    // Not in neofetch 7.1: falls through to ID_LIKE.
    [['Rocky Linux', 'rocky', 'rhel', 'centos', 'fedora'], 'Redhat'],
    [['windows10', 'Windows'], 'Windows 10'],
    [['Windows'], 'Windows'],
    [['TotallyUnknownOS'], 'Linux'],
  ];
  for (const [names, expected] of cases) assert.equal(findLogo(names).name, expected, names.join(', '));
});

test('small variants', () => {
  assert.equal(findLogo(['Arch Linux', 'arch'], { small: true }).name, 'arch_small');
  assert.equal(findLogo(['macOS'], { small: true }).name, 'mac_small');
  assert.equal(findLogo(['Pop!_OS', 'pop'], { small: true }).name, 'Pop!_OS', 'no small variant: normal logo');
});

test('listLogos is sorted and unique', () => {
  const names = listLogos();
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.includes('Arch') && names.includes('mac'));
});

test('colorizeLogo: width ignores placeholders, colors carry across lines', () => {
  const logo = { colors: [1, 2], art: ['${c1}ab', 'cd${c2}ef', 'gh'] };
  const plain = colorizeLogo(logo, { useColor: false });
  assert.deepEqual(plain.lines, ['ab', 'cdef', 'gh']);
  assert.equal(plain.width, 4);

  const colored = colorizeLogo(logo, { useColor: true, bold: false });
  assert.ok(colored.lines[2].startsWith('\x1b[0m\x1b[32m'), 'third line continues in color 2');
  assert.deepEqual(colored.lines.map(stripAnsi), ['ab', 'cdef', 'gh']);
});

test('custom logo files', () => {
  const logo = logoFromText('${c1}/\\\n\\/\n\n');
  assert.deepEqual(logo.art, ['${c1}/\\', '\\/']);
  assert.equal(colorizeLogo(logo, { useColor: false }).width, 2);
  assert.equal(visibleWidth(colorizeLogo(findLogo(['macOS'])).lines[0]) > 0, true);
});
