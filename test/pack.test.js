'use strict';
const assert = require('node:assert');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test, after } = require('node:test');
const { pack } = require('../src');
const { nameProblem, encodeName } = require('../src/names');
const png = require('./png');
const read = require('./read');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'folder-to-msix-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;

function app(files = {}) {
  const dir = path.join(root, `case ${++n}`);
  const put = (name, data) => {
    const f = path.join(dir, name);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, data);
    return f;
  };
  for (const [name, data] of Object.entries({ 'Example App.exe': 'MZ not a real program', ...files })) put('win-unpacked/' + name, data);
  return {
    dir,
    put,
    settings: {
      input: path.join(dir, 'win-unpacked'),
      output: path.join(dir, 'out/Example.msix'),
      identityName: 'ExampleCompany.ExampleApp',
      publisher: 'CN=Example Company, C=US',
      publisherDisplayName: 'Example Company',
      version: '1.2.3',
      displayName: 'Example App',
      executable: 'Example App.exe',
      icons: { square44: put('44.png', png(44, 44)), square150: put('150.png', png(150, 150)), store: put('50.png', png(50, 50)) },
    },
  };
}
const refuses = (settings, ...patterns) =>
  assert.rejects(pack(settings), (e) => {
    assert.equal(e.name, 'SettingsError', e.stack);
    for (const p of patterns) assert.match(e.message, p);
    return true;
  });

test('every file is inside, unchanged, and every block matches the block map', async () => {
  const random = crypto.randomBytes(300000);
  const files = { 'resources/app.asar': random, 'locales/en-US.pak': Buffer.alloc(65536, 'a'), 'just over.bin': Buffer.alloc(65537, 'b'), 'LICENSE': 'no extension', 'a/b/c/d.txt': 'deep', 'photo.jpg': random };
  const a = app(files);
  const result = await pack(a.settings);
  const p = read(result.output);
  for (const [name, data] of Object.entries(files)) assert.deepEqual(p.files.get('app/' + encodeName(name)), Buffer.from(data), name);
  assert.equal(p.map.get('app\\resources\\app.asar').length, 5);
  assert.equal(p.map.get('app\\locales\\en-US.pak').length, 1);
  assert.equal(p.map.get('app\\just over.bin').length, 2);
  assert.equal(p.map.size, p.names.length - 2, 'the block map lists everything but itself and the content types');
  assert.equal(result.files, p.map.size);
  assert.deepEqual(p.names.slice(-3), ['AppxManifest.xml', 'AppxBlockMap.xml', '[Content_Types].xml']);
  assert.equal(p.methods.get('app/photo.jpg'), 0, 'pictures are stored as they are');
  assert.equal(p.methods.get('app/resources/app.asar'), 8);
});

test('every file has a content type', async () => {
  const a = app({ 'LICENSE': 'x', 'settings.xml': '<a/>', 'odd.name with space': 'x', 'UPPER.TXT': 'x', 'resources/app.asar': 'x', '.hidden': 'x' });
  const p = read((await pack(a.settings)).output);
  for (const name of p.names) if (name !== '[Content_Types].xml') assert.ok(p.typeOf(name), name);
  assert.equal(p.typeOf('AppxManifest.xml'), 'application/vnd.ms-appx.manifest+xml');
  assert.equal(p.typeOf('AppxBlockMap.xml'), 'application/vnd.ms-appx.blockmap+xml');
  assert.equal(p.typeOf('app/settings.xml'), 'text/xml', 'an xml file of the app keeps its own type');
  assert.equal(p.typeOf('app/Example%20App.exe'), 'application/x-msdownload');
  assert.equal(p.typeOf('app/UPPER.TXT'), 'text/plain');
  assert.equal(p.typeOf('app/LICENSE'), 'application/octet-stream');
});

test('names with spaces, signs and other scripts', async () => {
  const names = ["it's (1) & more!.txt", 'पढ़ें.txt', '読んで/ファイル.txt', 'grüße, #1 [neu] {x} + 100%.txt', '😀.txt', 'a~b_c-d.txt'];
  const a = app(Object.fromEntries(names.map((x) => [x, x])));
  const p = read((await pack(a.settings)).output);
  for (const name of names) {
    assert.equal(p.files.get('app/' + encodeName(name))?.toString(), name);
    assert.ok(p.map.has('app\\' + name.replace('/', '\\')), name);
  }
  assert.equal(encodeName("a b!'()%é😀~"), 'a%20b%21%27%28%29%25%C3%A9%F0%9F%98%80~');
});

test('empty files', async () => {
  const a = app({ 'empty.txt': '', 'empty': '' });
  const p = read((await pack(a.settings)).output);
  assert.equal(p.files.get('app/empty.txt').length, 0);
  assert.deepEqual(p.map.get('app\\empty.txt'), []);
});

test('a large file is packed without reading it into memory at once', async () => {
  const a = app();
  const big = path.join(a.settings.input, 'big.bin');
  const size = 256 * 1024 * 1024 + 7;
  const part = crypto.randomBytes(1024 * 1024);
  const fd = fs.openSync(big, 'w');
  for (let i = 0; i < size; i += part.length) fs.writeSync(fd, part, 0, Math.min(part.length, size - i));
  fs.closeSync(fd);
  const script = `require(${JSON.stringify(path.resolve(__dirname, '../src'))}).pack(${JSON.stringify(a.settings)}).then(() => console.log(process.resourceUsage().maxRSS))`;
  const kb = Number(execFileSync(process.execPath, ['-e', script], { encoding: 'utf8' }));
  const p = read(a.settings.output);
  assert.equal(p.map.get('app\\big.bin').length, 4097);
  assert.ok(p.files.get('app/big.bin').equals(fs.readFileSync(big)));
  // Usually 110 to 160 MB, whatever the size of the file. Holding the file in memory would take more than 256 MB.
  assert.ok(kb < 220 * 1024, `used ${Math.round(kb / 1024)} MB of memory`);
});

test('the same input gives the same package', async () => {
  const files = { 'b.txt': 'b', 'a.txt': 'a', 'B/x.bin': crypto.randomBytes(100000) };
  const one = app(files);
  const two = app(Object.fromEntries(Object.entries(files).reverse()));
  const old = new Date(2001, 1, 1);
  fs.utimesSync(path.join(two.settings.input, 'a.txt'), old, old);
  const [x, y] = [await pack(one.settings), await pack(two.settings)];
  assert.ok(fs.readFileSync(x.output).equals(fs.readFileSync(y.output)));
});

test('the manifest says what the settings say', async () => {
  const a = app({ 'bin/run.exe': 'MZ' });
  Object.assign(a.settings, {
    displayName: 'Tom & "Jerry" <1>', executable: 'bin\\run.exe', arguments: '--from "store"', architecture: 'arm64', version: '4.5.6.0', languages: ['en-us', 'hi-in'], backgroundColor: '#1A73E8',
    capabilities: ['device:microphone', 'internetClient', 'rescap:broadFileSystemAccess', 'uap:picturesLibrary', 'internetClient'],
  });
  a.settings.icons.wide310 = a.put('310.png', png(310, 150));
  const m = read((await pack(a.settings)).output).manifest;
  assert.match(m, /<Identity Name="ExampleCompany\.ExampleApp" Publisher="CN=Example Company, C=US" Version="4\.5\.6\.0" ProcessorArchitecture="arm64" \/>/);
  assert.match(m, /<DisplayName>Tom &amp; &quot;Jerry&quot; &lt;1&gt;<\/DisplayName>/);
  assert.match(m, /Executable="app\\bin\\run\.exe" EntryPoint="Windows\.FullTrustApplication" uap10:Parameters="--from &quot;store&quot;"/);
  assert.match(m, /Wide310x150Logo="Assets\\Wide310x150Logo\.png"/);
  assert.deepEqual([...m.matchAll(/Capability Name="(\w+)"/g)].map((x) => x[1]), ['internetClient', 'picturesLibrary', 'runFullTrust', 'broadFileSystemAccess', 'microphone']);
  assert.match(m, /<Resource Language="en-us" \/>\s+<Resource Language="hi-in" \/>/);
});

test('your own manifest: the folder is packed as it is', async () => {
  const a = app({ 'Assets/x.png': png(44, 44) });
  const manifest = a.put('AppxManifest.xml', '<Package>own</Package>');
  const p = read((await pack({ input: a.settings.input, output: a.settings.output, manifest })).output);
  assert.equal(p.manifest, '<Package>own</Package>');
  assert.ok(p.files.has('Example%20App.exe') && p.files.has('Assets/x.png'));
  await refuses({ ...a.settings, manifest }, /no effect.*identityName/);

  // Pictures that are given as settings may not meet a file of the folder.
  const icons = { store: a.settings.icons.store };
  await refuses({ input: a.settings.input, output: a.settings.output, manifest, icons: { store: a.put('win-unpacked/Assets/StoreLogo.png', png(50, 50)) } }, /Assets\/StoreLogo\.png: this file would be in the package twice/);
  const b = app({ 'assets/x.png': png(44, 44) });
  await refuses({ input: b.settings.input, output: b.settings.output, manifest, icons }, /Windows cannot tell this name from/);
});

test('settings with mistakes are refused, all at once', async () => {
  const a = app();
  const with_ = (more) => ({ ...a.settings, ...more });
  await refuses(with_({ version: '1.2', publisher: 'Example Company', identityName: 'my app' }), /version has/, /publisher has/, /identityName has/);
  for (const version of ['', '1', '1.2.3-beta', '1.2.3.4.5', '1.2.70000', '01.2.3', '0.0.0.0', undefined]) await refuses(with_({ version }), /version/);
  for (const publisher of ['CN=', 'CN=A,O=B', 'CN=A;B', 'CN="open', 'XX=Example', 5]) await refuses(with_({ publisher }), /publisher/);
  for (const executable of ['../run.exe', 'a/../../run.exe', 'C:\\run.exe', '/run.exe', 'run.txt', 'missing.exe', undefined]) await refuses(with_({ executable }), /executable/);
  await refuses(with_({ capabilities: ['microphone'] }), /Unknown capability "microphone"/);
  await refuses(with_({ architecture: 'mips' }), /architecture/);
  await refuses(with_({ identityname: 'x' }), /identityname is not a setting/);
  await refuses(with_({ input: path.join(a.dir, 'nothing') }), /input is not a folder/);
  await refuses(with_({ output: path.join(a.settings.input, 'x.msix') }), /inside the input folder/);
  await refuses({}, /input is missing/);
  assert.ok(!fs.existsSync(a.settings.output) && !fs.existsSync(a.settings.output + '.part'), 'nothing was written');
});

test('publishers and versions that are right', async () => {
  const a = app();
  for (const publisher of ['CN=Example Company', 'CN=A.B (C) & D, O="Example, Inc.", L=New York, S=NY, C=US', 'CN=12345678-ABCD-1234-ABCD-1234567890AB', 'CN=Test, OID.2.25.311729368913984317654407730594956997722=1'])
    await pack({ ...a.settings, publisher });
  assert.deepEqual((await pack(a.settings)).warnings, []);
  assert.match((await pack({ ...a.settings, version: '0.1.0.7' })).warnings.join(), /fourth number.*start with 0/);
});

test('icons that are missing or wrong', async () => {
  const a = app();
  const icons = (more) => ({ ...a.settings, icons: { ...a.settings.icons, ...more } });
  await refuses({ ...a.settings, icons: undefined }, /icons has to list/);
  await refuses({ ...a.settings, icons: {} }, /square44 is missing/, /square150 is missing/, /store is missing/);
  await refuses(icons({ store: path.join(a.dir, 'none.png') }), /store does not exist/);
  await refuses(icons({ store: a.put('fake.png', 'this is not a picture at all') }), /store is not a PNG/);
  await refuses(icons({ square44: a.put('wide.png', png(88, 44)) }), /square44 has to have the shape 44 x 44, but is 88 x 44/);
  await refuses(icons({ square310: a.settings.icons.store }), /Unknown icon "square310"/);
  assert.match((await pack(icons({ square150: a.put('small.png', png(100, 100)) }))).warnings.join(), /only 100 x 100/);
});

test('files that cannot be packed', { skip: process.platform === 'win32' && 'Windows cannot even create them' }, async () => {
  const link = app();
  fs.symlinkSync(os.homedir(), path.join(link.settings.input, 'home'));
  await refuses(link.settings, /home: links are not packed/);
  const names = app({ 'con.txt': 'x', 'ends with dot.': 'x', 'what?.txt': 'x', 'back\\slash.txt': 'x' });
  await refuses(names.settings, /con\.txt: Windows keeps this name/, /ends with dot\.: /, /what\?\.txt: /, /back\\slash\.txt: /);
  assert.ok(!fs.existsSync(names.settings.output));
  const empty = app();
  fs.rmSync(path.join(empty.settings.input, 'Example App.exe'));
  await refuses(empty.settings, /executable is not in the input folder/);
});

test('names that belong to the package or to Windows', () => {
  for (const name of ['AppxManifest.xml', 'appxblockmap.xml', 'AppxSignature.p7x', '[Content_Types].xml', 'AppxMetadata/CodeIntegrity.cat', 'app/_rels/a/x.rels', 'x'.repeat(256), 'a\uffff', '\ud800', 'Microsoft.System.Package.Metadata/x', '../x', 'a//b', 'NUL', 'com1.txt', 'x ', 'xn--a.txt', 'a:b'])
    assert.notEqual(nameProblem(name), '', name);
  for (const name of ['app/AppxManifest.xml', 'app/AppxMetadata/x', 'app/x.rels', 'app/_rels/x.txt', 'x'.repeat(255), 'console.txt', 'com10.txt', 'com0', '.env', 'a b.c.d', '%41']) assert.equal(nameProblem(name), '', name);
});

test('the command: config file, flags that win over it, and errors', () => {
  const a = app();
  const cli = path.resolve(__dirname, '../bin/folder-to-msix.js');
  const { input, output, icons, ...rest } = a.settings;
  const local = (f) => path.relative(a.dir, f);
  const config = a.put('msix.json', JSON.stringify({ ...rest, input: 'win-unpacked', output: 'out/Example.msix', icons: Object.fromEntries(Object.entries(icons).map(([k, v]) => [k, local(v)])) }));
  const good = spawnSync(process.execPath, [cli, '--config', config, '--version', '9.8.7', '--capability', 'internetClient'], { encoding: 'utf8', cwd: root });
  assert.equal(good.status, 0, good.stderr);
  assert.match(good.stdout, /not signed yet/);
  assert.match(read(output).manifest, /Version="9\.8\.7\.0"[^]*internetClient/);
  const bad = spawnSync(process.execPath, [cli, '--config', config, '--version', 'x'], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /^version has to be/);
  assert.doesNotMatch(bad.stderr, /\n\s+at /, 'no stack trace for a wrong setting');
  assert.match(spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8' }).stdout, /--identity-name/);
});
