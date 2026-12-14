#!/usr/bin/env node
import { run } from '../src/cli.js';
import { c } from '../src/format.js';

run().catch((err) => {
  console.error(`\n${c.red('Erro:')} ${err.message || err}\n`);
  process.exit(1);
});
