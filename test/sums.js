'use strict';
/* node test/sums.js <folder>: one line for every file, with its SHA-256 sum. Used to compare a folder before packing and after unpacking. */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = process.argv[2];
const lines = fs
  .readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && e.name !== '.DS_Store')
  .map((e) => path.join(e.parentPath ?? e.path, e.name))
  .map((f) => `${crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')}  ${path.relative(root, f).replace(/\\/g, '/')}`);
process.stdout.write(lines.sort((a, b) => (a.slice(66) < b.slice(66) ? -1 : 1)).join('\n') + '\n');
