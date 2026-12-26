'use strict';
/* node test/odd-names.js <folder>: adds files with names and sizes that are easy to get wrong. */
const fs = require('fs');
const path = require('path');

const dir = path.join(process.argv[2], "odd names, it's (1) & more!");
fs.mkdirSync(dir, { recursive: true });
for (const name of ['पढ़ें.txt', '読んで.txt', 'grüße #1 [neu] {x} + 100%.txt', '😀.txt', 'no extension']) fs.writeFileSync(path.join(dir, name), name);
fs.writeFileSync(path.join(dir, 'empty.txt'), '');
fs.writeFileSync(path.join(dir, 'one block.bin'), Buffer.alloc(65536, 1));
fs.writeFileSync(path.join(dir, 'one block and a byte.bin'), Buffer.alloc(65537, 2));
