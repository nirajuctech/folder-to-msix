'use strict';
/*
 * Writes the package file: a zip whose files are cut into blocks of 64 KB, with a list of the SHA-256 sum of every
 * block (AppxBlockMap.xml). Each block is compressed by itself, so Windows can fetch and check single blocks.
 */
const crypto = require('crypto');
const fs = require('fs');
const zlib = require('zlib');
const { promisify } = require('util');
const { encodeName } = require('./names');
const { extensionOf, typeOf, isStored } = require('./types');
const deflate = promisify(zlib.deflateRaw);

const BLOCK = 64 * 1024;
const BATCH = 64; // blocks compressed at the same time: at most 4 MB of a file are in memory
const MAX = 0xffffffff; // sizes and positions are written with 32 bits
const DATE = 0x0021; // 1 January 1980, always the same, so that the same input gives the same package
const END = Buffer.from([3, 0]); // closes a compressed file whose blocks were all left open

const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

class PackageWriter {
  constructor(file) {
    this.fd = fs.openSync(file, 'w');
    this.at = 0;
    this.central = [];
    this.map = [];
    this.defaults = new Map(); // extension -> content type
    this.overrides = [];
  }

  _write(data) {
    let done = 0;
    while (done < data.length) done += fs.writeSync(this.fd, data, done, data.length - done, this.at + done);
    this.at += data.length;
  }

  _addType(name, type) {
    const encoded = encodeName(name);
    const ext = extensionOf(encoded);
    if (ext && !this.defaults.has(ext)) this.defaults.set(ext, type);
    else if (!ext || this.defaults.get(ext) !== type) this.overrides.push([encoded, type]);
  }

  // read(size) hands out the next `size` bytes of the file.
  async _add(zipName, size, read, { stored, listedAs }) {
    const name = Buffer.from(zipName, 'latin1');
    const start = this.at;
    const headerSize = 30 + name.length;
    if (size > MAX || start > MAX) throw new Error('Packages and files of more than 4 GB are not supported.');
    this.at += headerSize; // the header is written last, when the sizes are known

    let crc = 0;
    const blocks = [];
    for (let left = size; left > 0; ) {
      const batch = [];
      while (left > 0 && batch.length < BATCH) {
        const block = read(Math.min(left, BLOCK));
        crc = zlib.crc32(block, crc);
        batch.push(block);
        left -= block.length;
      }
      const packed = stored ? batch : await Promise.all(batch.map((b) => deflate(b, { level: 9, finishFlush: zlib.constants.Z_FULL_FLUSH })));
      batch.forEach((block, i) => {
        blocks.push({ hash: crypto.createHash('sha256').update(block).digest('base64'), size: packed[i].length });
        this._write(packed[i]);
      });
    }
    if (!stored) this._write(END);
    const packedSize = this.at - start - headerSize;
    if (packedSize > MAX || this.at > MAX) throw new Error('Packages and files of more than 4 GB are not supported.');

    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(45, 4); // version needed: 4.5
    h.writeUInt16LE(stored ? 0 : 8, 8);
    h.writeUInt16LE(DATE, 12);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(packedSize, 18);
    h.writeUInt32LE(size, 22);
    h.writeUInt16LE(name.length, 26);
    const header = Buffer.concat([h, name]);
    fs.writeSync(this.fd, header, 0, header.length, start);

    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(45, 4);
    h.copy(c, 6, 4, 30);
    c.writeUInt32LE(start, 42);
    this.central.push(Buffer.concat([c, name]));

    if (listedAs) {
      const inner = blocks.map((b) => `<Block Hash="${b.hash}"${stored ? '' : ` Size="${b.size}"`}/>`).join('');
      this.map.push(`<File Name="${xml(listedAs.replace(/\//g, '\\'))}" Size="${size}" LfhSize="${headerSize}">${inner}</File>`);
    }
  }

  async addFile(name, file) {
    const fd = fs.openSync(file, 'r');
    try {
      const { size } = fs.fstatSync(fd);
      const read = (n) => {
        const b = Buffer.alloc(n);
        for (let got = 0; got < n; ) {
          const more = fs.readSync(fd, b, got, n - got, null);
          if (!more) throw new Error(`${name} became shorter while it was being packed.`);
          got += more;
        }
        return b;
      };
      this._addType(name, typeOf(name));
      await this._add(encodeName(name), size, read, { stored: !size || isStored(name), listedAs: name });
    } finally {
      fs.closeSync(fd);
    }
  }

  async _addText(zipName, text, listedAs) {
    const data = Buffer.from(text);
    let at = 0;
    await this._add(zipName, data.length, (n) => data.subarray(at, (at += n)), { stored: false, listedAs });
  }

  // The three files that describe the package come last, in this order.
  async finish(manifest) {
    this._addType('AppxManifest.xml', 'application/vnd.ms-appx.manifest+xml');
    await this._addText('AppxManifest.xml', manifest, 'AppxManifest.xml');
    await this._addText(
      'AppxBlockMap.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="no"?>\r\n<BlockMap xmlns="http://schemas.microsoft.com/appx/2010/blockmap" HashMethod="http://www.w3.org/2001/04/xmlenc#sha256">${this.map.join('')}</BlockMap>`
    );
    this.overrides.push(['AppxBlockMap.xml', 'application/vnd.ms-appx.blockmap+xml']);
    const types =
      [...this.defaults].map(([ext, type]) => `<Default Extension="${xml(ext)}" ContentType="${type}"/>`).join('') +
      this.overrides.map(([name, type]) => `<Override PartName="/${xml(name)}" ContentType="${type}"/>`).join('');
    await this._addText('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${types}</Types>`);

    const start = this.at;
    for (const c of this.central) this._write(c);
    const size = this.at - start;
    const z = Buffer.alloc(56 + 20 + 22);
    z.writeUInt32LE(0x06064b50, 0); // these packages always use the "zip64" ending
    z.writeBigUInt64LE(44n, 4);
    z.writeUInt16LE(45, 12);
    z.writeUInt16LE(45, 14);
    z.writeBigUInt64LE(BigInt(this.central.length), 24);
    z.writeBigUInt64LE(BigInt(this.central.length), 32);
    z.writeBigUInt64LE(BigInt(size), 40);
    z.writeBigUInt64LE(BigInt(start), 48);
    z.writeUInt32LE(0x07064b50, 56);
    z.writeBigUInt64LE(BigInt(start + size), 64);
    z.writeUInt32LE(1, 72);
    z.writeUInt32LE(0x06054b50, 76);
    z.fill(0xff, 84, 96); // "look in the zip64 part"
    this._write(z);
    this.close();
  }

  close() {
    if (this.fd !== null) fs.closeSync(this.fd);
    this.fd = null;
  }
}

module.exports = { PackageWriter, xml, BLOCK };
