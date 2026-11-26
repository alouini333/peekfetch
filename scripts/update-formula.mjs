#!/usr/bin/env node
// Print the Homebrew formula for a released tag, with the tarball's sha256 filled in.
// Usage: node scripts/update-formula.mjs v0.1.0 > Formula/peekfetch.rb

import { createHash } from 'node:crypto';

const tag = process.argv[2];
if (!/^v\d+\.\d+\.\d+/.test(tag ?? '')) {
  console.error('usage: update-formula.mjs <tag, e.g. v0.1.0>');
  process.exit(1);
}

const url = `https://github.com/alouini333/peekfetch/archive/refs/tags/${tag}.tar.gz`;
const res = await fetch(url);
if (!res.ok) {
  console.error(`download failed: ${res.status} ${url}`);
  process.exit(1);
}
const sha256 = createHash('sha256').update(Buffer.from(await res.arrayBuffer())).digest('hex');

process.stdout.write(`class Peekfetch < Formula
  desc "Fast, dependency-free system info tool (neofetch alternative)"
  homepage "https://github.com/alouini333/peekfetch"
  url "${url}"
  sha256 "${sha256}"
  license "MIT"

  depends_on "node"

  def install
    system "npm", "install", *std_npm_args
    bin.install_symlink libexec.glob("bin/*")
  end

  test do
    assert_match version.to_s, shell_output("#{bin}/peekfetch --version")
    assert_match "Kernel:", shell_output("#{bin}/peekfetch --stdout -m kernel")
  end
end
`);
