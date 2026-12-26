'use strict';
/*
 * Reads a package back without using any code of the packer, and checks it the way Windows does: every block on its own
 * against the block map. Returns { files: Map(name in the zip -> content), names, map, types, manifest }.
 */
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const zlib = require('zlib');

const unxml = (s) => s.replace(/&(amp|lt|gt|quot);/g, (_, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"' })[n]);
const attributes = (tag) => Object.fromEntries([...tag.matchAll(/([\w:]+)="([^"]*)"/g)].map((m) => [m[1], unxml(m[2])]));

module.exports = function read(file) {
  const z = fs.readFileSync(file);
  const end = z.length - 22;
  assert.equal(z.readUInt32LE(end), 0x06054b50, 'end of the zip');
  assert.equal(z.readUInt32LE(end - 20), 0x07064b50, 'zip64 locator');
  const end64 = Number(z.readBigUInt64LE(end - 12));
  assert.equal(z.readUInt32LE(end64), 0x06064b50, 'zip64 end');
  const count = Number(z.readBigUInt64LE(end64 + 32));
  let at = Number(z.readBigUInt64LE(end64 + 48));
  assert.equal(at + Number(z.readBigUInt64LE(end64 + 40)), end64, 'the list of files ends where zip64 starts');

  const entries = [];
  let next = 0;
  for (let i = 0; i < count; i++) {
    assert.equal(z.readUInt32LE(at), 0x02014b50, 'entry in the list of files');
    const nameLength = z.readUInt16LE(at + 28);
    const name = z.toString('latin1', at + 46, at + 46 + nameLength);
    assert.match(name, /^[\x21-\x7e]+$/, 'names inside the zip are plain ASCII');
    const e = { name, method: z.readUInt16LE(at + 10), crc: z.readUInt32LE(at + 16), packed: z.readUInt32LE(at + 20), size: z.readUInt32LE(at + 24), start: z.readUInt32LE(at + 42) };
    assert.equal(e.start, next, 'no gaps between the files');
    assert.equal(z.readUInt32LE(e.start), 0x04034b50);
    assert.deepEqual(z.subarray(e.start + 4, e.start + 30), z.subarray(at + 6, at + 32), 'both headers say the same');
    assert.equal(z.toString('latin1', e.start + 30, e.start + 30 + nameLength), name);
    e.data = e.start + 30 + nameLength;
    next = e.data + e.packed;
    at += 46 + nameLength;
    entries.push(e);
  }

  const files = new Map();
  for (const e of entries) {
    const raw = z.subarray(e.data, e.data + e.packed);
    const content = e.method === 8 ? zlib.inflateRawSync(raw) : raw;
    assert.equal(content.length, e.size, e.name);
    assert.equal(zlib.crc32(content), e.crc, e.name);
    files.set(e.name, content);
  }

  const mapText = files.get('AppxBlockMap.xml').toString();
  const map = new Map();
  for (const [, tag, inner] of mapText.matchAll(/<File ([^>]*)>(.*?)<\/File>/g)) {
    const f = attributes(tag);
    const zipName = [...entries].find((e) => decodeURIComponent(e.name).replace(/\//g, '\\') === f.Name);
    assert.ok(zipName, `${f.Name} is in the zip`);
    assert.equal(Number(f.LfhSize), zipName.data - zipName.start, `${f.Name}: size of the header`);
    assert.equal(Number(f.Size), zipName.size, `${f.Name}: size`);
    const blocks = [...inner.matchAll(/<Block ([^>]*)\/>/g)].map((m) => attributes(m[1]));
    assert.equal(blocks.length, Math.ceil(zipName.size / 65536), `${f.Name}: number of blocks`);
    let from = zipName.data;
    let left = zipName.size;
    for (const b of blocks) {
      const wanted = Math.min(left, 65536);
      assert.equal('Size' in b, zipName.method === 8, `${f.Name}: only compressed blocks name their size`);
      const packed = z.subarray(from, (from += Number(b.Size ?? wanted)));
      // finishFlush lets a block be read that is not the end of the stream.
      const block = zipName.method === 8 ? zlib.inflateRawSync(packed, { finishFlush: zlib.constants.Z_SYNC_FLUSH }) : packed;
      assert.equal(block.length, wanted, `${f.Name}: every block but the last has 64 KB`);
      assert.equal(crypto.createHash('sha256').update(block).digest('base64'), b.Hash, `${f.Name}: sum of a block`);
      left -= wanted;
    }
    assert.equal(zipName.data + zipName.packed - from, zipName.method === 8 ? 2 : 0, `${f.Name}: nothing but the end mark follows`);
    map.set(f.Name, blocks);
  }

  const typesText = files.get('[Content_Types].xml').toString();
  const defaults = new Map([...typesText.matchAll(/<Default ([^>]*)\/>/g)].map((m) => attributes(m[1])).map((a) => [a.Extension, a.ContentType]));
  const overrides = new Map([...typesText.matchAll(/<Override ([^>]*)\/>/g)].map((m) => attributes(m[1])).map((a) => [a.PartName, a.ContentType]));
  const typeOf = (name) => overrides.get('/' + name) ?? defaults.get(/\.([^./]*)$/.exec(name)?.[1].toLowerCase());
  return { files, names: entries.map((e) => e.name), methods: new Map(entries.map((e) => [e.name, e.method])), map, typeOf, manifest: files.get('AppxManifest.xml').toString() };
};
