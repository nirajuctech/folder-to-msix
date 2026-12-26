'use strict';
/* Checks every setting before anything is written, and collects all problems instead of stopping at the first. */
const fs = require('fs');
const path = require('path');

const ARCHITECTURES = ['x64', 'arm64', 'x86', 'neutral'];
const ICONS = { square44: 44, square150: 150, store: 50, wide310: [310, 150] };
const REQUIRED_ICONS = ['square44', 'square150', 'store'];
// Capabilities that need no prefix, from Microsoft's published manifest schema.
const PLAIN_CAPABILITIES = ['internetClient', 'internetClientServer', 'privateNetworkClientServer', 'allJoyn', 'codeGeneration'];
const CAPABILITY = /^(uap|rescap|device):[A-Za-z0-9.-]{1,255}$/;
const VERSION_PART = /^(0|[1-9]\d{0,4})$/;
// Microsoft's pattern for a publisher: CN=..., O=..., C=... separated by a comma and one space.
const FIELD = '(?:CN|L|O|OU|E|C|S|STREET|T|G|I|SN|DC|SERIALNUMBER|Description|PostalCode|POBox|Phone|X21Address|dnQualifier|OID\\.(?:0|[1-9]\\d*)(?:\\.(?:0|[1-9]\\d*))+)';
const PART = `${FIELD}=(?:[^,+="<>#;]+|"[^"]*")`;
const PUBLISHER = new RegExp(`^${PART}(?:, ${PART})*$`);

const KNOWN = [
  'input', 'output', 'manifest', 'identityName', 'publisher', 'publisherDisplayName', 'version', 'displayName', 'description', 'executable',
  'arguments', 'architecture', 'applicationId', 'icons', 'backgroundColor', 'capabilities', 'languages', 'minVersion', 'maxVersionTested',
];

function versionOf(value, parts) {
  const list = String(value ?? '').split('.');
  const ok = parts.includes(list.length) && list.every((p) => VERSION_PART.test(p) && Number(p) <= 65535);
  return ok ? [...list, '0', '0'].slice(0, 4) : null;
}

// Returns { width, height }, or a sentence that says what is wrong.
function pngSize(file) {
  let head;
  try {
    const fd = fs.openSync(file, 'r');
    head = Buffer.alloc(24);
    const n = fs.readSync(fd, head, 0, 24, 0);
    fs.closeSync(fd);
    if (n < 24) return 'is not a PNG picture';
  } catch (e) {
    return e.code === 'ENOENT' ? 'does not exist' : `cannot be read (${e.code})`;
  }
  if (head.toString('latin1', 0, 8) !== '\x89PNG\r\n\x1a\n' || head.toString('latin1', 12, 16) !== 'IHDR') return 'is not a PNG picture';
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

class SettingsError extends Error {
  constructor(problems) {
    super(problems.length === 1 ? problems[0] : `${problems.length} settings need a change:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'SettingsError';
    this.problems = problems;
  }
}

function checkOptions(given) {
  const problems = [];
  const warnings = [];
  const o = { architecture: 'x64', applicationId: 'App', backgroundColor: 'transparent', capabilities: [], languages: ['en-us'], minVersion: '10.0.17763.0', maxVersionTested: '10.0.26100.0', icons: {}, ...given };
  const need = (ok, text) => ok || problems.push(text);
  const text = (key, max, what) => {
    const v = o[key];
    if (v === undefined || v === '') return problems.push(`${key} is missing: ${what}.`);
    if (typeof v !== 'string' || v !== v.trim() || /[\u0000-\u001f]/.test(v) || v.length > max) problems.push(`${key} has to be plain text without spaces at its ends, at most ${max} characters.`);
  };

  for (const key of Object.keys(given)) need(KNOWN.includes(key), `${key} is not a setting of this tool.`);
  if (!o.input || typeof o.input !== 'string') problems.push('input is missing: the folder with the Windows app, such as dist/win-unpacked.');
  else need(fs.statSync(o.input, { throwIfNoEntry: false })?.isDirectory(), `input is not a folder: ${o.input}`);
  if (!o.output || typeof o.output !== 'string') problems.push('output is missing: the package to write, such as dist/Example.msix.');
  else {
    need(/\.(msix|appx)$/i.test(o.output), `output has to end in .msix: ${o.output}`);
    if (o.input) {
      const rel = path.relative(path.resolve(o.input), path.resolve(o.output));
      need(rel.startsWith('..') || path.isAbsolute(rel), 'output may not be inside the input folder, or the package would pack itself.');
    }
  }

  if (o.manifest !== undefined) {
    need(fs.statSync(o.manifest, { throwIfNoEntry: false })?.isFile(), `manifest does not exist: ${o.manifest}`);
    const extra = Object.keys(given).filter((k) => !['input', 'output', 'manifest', 'icons'].includes(k));
    need(!extra.length, `With your own manifest these settings have no effect, so leave them out: ${extra.join(', ')}.`);
  } else {
    if (typeof o.identityName !== 'string' || !/^[-.A-Za-z0-9]{3,50}$/.test(o.identityName)) problems.push('identityName has to be 3 to 50 letters (A-Z), digits, dots or dashes, such as ExampleCompany.ExampleApp.');
    if (typeof o.publisher !== 'string' || o.publisher.length > 8192 || !PUBLISHER.test(o.publisher))
      problems.push('publisher has to be the exact subject of the signing certificate, such as "CN=Example Company, C=US", with a comma and one space between the parts.');
    text('publisherDisplayName', 256, 'the company name that people see');
    text('displayName', 256, 'the app name that people see');
    if (o.description === undefined) o.description = o.displayName; // a missing name has been reported already
    else text('description', 2048, 'one sentence about the app');

    const version = versionOf(o.version, [3, 4]);
    if (!version) problems.push('version has to be three or four numbers from 0 to 65535, such as 1.2.0 or 1.2.0.0. Endings such as -beta are not possible.');
    else {
      o.version = version.join('.');
      need(version.some((p) => p !== '0'), 'version may not be 0.0.0.0.');
      if (version[3] !== '0') warnings.push('The Microsoft Store keeps the fourth number of the version for itself and wants it to be 0.');
      if (version[0] === '0') warnings.push('The Microsoft Store does not take versions that start with 0.');
    }
    for (const key of ['minVersion', 'maxVersionTested']) need(versionOf(o[key], [4]), `${key} has to be a Windows version with four numbers, such as 10.0.17763.0.`);

    if (typeof o.executable !== 'string' || !o.executable) problems.push('executable is missing: the .exe that starts the app, such as "Example App.exe".');
    else {
      o.executable = o.executable.replace(/\\/g, '/');
      if (o.executable.split('/').some((p) => !p || p === '.' || p === '..') || /^[a-z]:/i.test(o.executable)) problems.push('executable has to be a path inside the input folder, without "..".');
      else {
        need(/\.exe$/i.test(o.executable), 'executable has to end in .exe.');
        if (typeof o.input === 'string') need(fs.statSync(path.join(o.input, o.executable), { throwIfNoEntry: false })?.isFile(), `executable is not in the input folder: ${o.executable}`);
      }
    }
    if (o.arguments !== undefined) text('arguments', 2048, '');
    need(ARCHITECTURES.includes(o.architecture), `architecture has to be one of ${ARCHITECTURES.join(', ')}.`);
    need(typeof o.applicationId === 'string' && o.applicationId.length <= 64 && /^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)*$/.test(o.applicationId), 'applicationId has to be letters and digits, starting with a letter, at most 64 characters.');
    need(/^(transparent|#[0-9a-f]{6})$/i.test(o.backgroundColor), 'backgroundColor has to be "transparent" or a colour such as #1A73E8.');
    if (!Array.isArray(o.languages) || !o.languages.length || !o.languages.every((l) => /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(l))) problems.push('languages has to be a list of language codes such as "en-us".');
    if (!Array.isArray(o.capabilities)) problems.push('capabilities has to be a list.');
    else for (const c of o.capabilities) need(PLAIN_CAPABILITIES.includes(c) || CAPABILITY.test(c), `Unknown capability "${c}". Without a prefix only ${PLAIN_CAPABILITIES.join(', ')} are possible; write others as uap:..., rescap:... or device:...`);
  }

  if (!o.icons || typeof o.icons !== 'object' || Array.isArray(o.icons)) problems.push('icons has to list the pictures: square44, square150 and store.');
  else {
    for (const [key, file] of Object.entries(o.icons)) {
      const wanted = ICONS[key];
      if (!wanted) {
        problems.push(`Unknown icon "${key}". Possible are ${Object.keys(ICONS).join(', ')}.`);
        continue;
      }
      const [w, h] = [].concat(wanted, wanted);
      const size = pngSize(String(file));
      if (typeof size === 'string') problems.push(`The icon ${key} ${size}: ${file}`);
      else if (size.width * h !== size.height * w) problems.push(`The icon ${key} has to have the shape ${w} x ${h}, but is ${size.width} x ${size.height}: ${file}`);
      else if (size.width < w) warnings.push(`The icon ${key} is only ${size.width} x ${size.height}; ${w} x ${h} or more looks sharper.`);
    }
    if (o.manifest === undefined) for (const key of REQUIRED_ICONS) need(o.icons[key], `The icon ${key} is missing (PNG, ${ICONS[key]} x ${ICONS[key]} pixels or larger).`);
  }

  if (problems.length) throw new SettingsError(problems);
  return { options: o, warnings };
}

module.exports = { checkOptions, SettingsError, KNOWN, ICONS };
