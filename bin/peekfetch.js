#!/usr/bin/env node
import { main } from '../src/index.js';

// `peekfetch | head -3` closes the pipe early; that is not an error.
process.stdout.on('error', (err) => {
  if (err.code === 'EPIPE') process.exit(0);
  throw err;
});

const code = await main(process.argv.slice(2));

// A probe that timed out may still have a child process running. Exit once stdout
// has flushed instead of waiting for it.
process.stdout.write('', () => process.exit(code));
