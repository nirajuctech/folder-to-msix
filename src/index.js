'use strict';
const fs = require('fs');
const path = require('path');
const { checkOptions, SettingsError } = require('./options');
const { buildManifest, ICON_FILES, APP } = require('./manifest');
const { PackageWriter } = require('./writer');
const { nameProblem } = require('./names');

const SKIPPED = new Set(['.DS_Store']); // Finder leaves these behind on a Mac

function listFiles(root) {
  const files = [];
  const problems = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const name = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(name);
      else if (entry.isSymbolicLink()) problems.push(`${name}: links are not packed, because they can lead out of the folder`);
      else if (!entry.isFile()) problems.push(`${name}: this is neither a file nor a folder`);
      else if (!SKIPPED.has(entry.name)) files.push(name);
    }
  };
  walk('');
  // Always the same order, whatever the disk returns.
  return { files: files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), problems };
}

function checkNames(names) {
  const problems = [];
  const seen = new Map(); // folders and files in small letters -> as they are written
  const files = new Set();
  for (const name of names) {
    const problem = nameProblem(name);
    if (problem) problems.push(`${name}: ${problem}`);
    if (files.has(name)) problems.push(`${name}: this file would be in the package twice`);
    files.add(name);
    const parts = name.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const part = parts.slice(0, i).join('/');
      const key = part.toLowerCase();
      if (!seen.has(key)) seen.set(key, part);
      else if (seen.get(key) !== part) {
        problems.push(`${part}: Windows cannot tell this name from ${seen.get(key)}`);
        break;
      }
    }
  }
  return problems;
}

/**
 * Packs a folder with a Windows app into an MSIX package. The settings are described in the README.
 * Resolves to { output, files, size, warnings }.
 */
async function pack(settings) {
  const { options: o, warnings } = checkOptions(settings || {});
  const found = listFiles(o.input);
  const own = o.manifest !== undefined;
  // With your own manifest the folder is packed as it is; otherwise the app goes into app/ and the pictures into Assets/.
  const entries = found.files.map((name) => [own ? name : APP + name, path.join(o.input, name)]);
  for (const [key, file] of Object.entries(o.icons)) entries.push([ICON_FILES[key], file]);
  const problems = [...found.problems, ...checkNames(entries.map(([name]) => name))];
  if (!found.files.length) problems.push('The input folder is empty.');
  if (problems.length) throw new SettingsError(problems);

  const manifest = own ? fs.readFileSync(o.manifest, 'utf8') : buildManifest(o);
  fs.mkdirSync(path.dirname(path.resolve(o.output)), { recursive: true });
  const part = o.output + '.part'; // a package that fails half way never gets the final name
  const writer = new PackageWriter(part);
  try {
    for (const [name, file] of entries) await writer.addFile(name, file);
    await writer.finish(manifest);
    fs.renameSync(part, o.output);
  } catch (e) {
    writer.close();
    fs.rmSync(part, { force: true });
    throw e;
  }
  return { output: o.output, files: entries.length + 1, size: fs.statSync(o.output).size, warnings };
}

module.exports = { pack, SettingsError };
