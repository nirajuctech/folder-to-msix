#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const { parseArgs } = require('util');
const { pack, SettingsError } = require('../src');
const { KNOWN, ICONS } = require('../src/options');

const HELP = `Packs a Windows app folder into an MSIX package. The package is not signed.

  folder-to-msix --config msix.json [settings]

Every setting of the config file can also be given here, and then wins over the file:

  --input <folder>                  the Windows app, such as dist/win-unpacked
  --output <file.msix>              the package to write
  --identity-name <name>            such as ExampleCompany.ExampleApp
  --publisher <subject>             such as "CN=Example Company"; has to match the signing certificate
  --publisher-display-name <name>   the company name that people see
  --version <1.2.3 or 1.2.3.0>      the version of the package
  --display-name <name>             the app name that people see
  --description <text>              one sentence about the app (default: the app name)
  --executable <file.exe>           the program to start, inside the input folder
  --arguments <text>                what the program is started with
  --architecture <x64>              x64, arm64, x86 or neutral (default: x64)
  --application-id <App>            the name of the app inside the package (default: App)
  --icon-square44 <file.png>        44 x 44, or larger
  --icon-square150 <file.png>       150 x 150, or larger
  --icon-store <file.png>           50 x 50, or larger
  --icon-wide310 <file.png>         310 x 150, or larger (optional)
  --background-color <#RRGGBB>      behind the icon (default: transparent)
  --capability <name>               can be repeated; runFullTrust is always there
  --language <en-us>                can be repeated
  --min-version <10.0.17763.0>      the oldest Windows version
  --max-version-tested <version>    the newest Windows version you have tested
  --manifest <AppxManifest.xml>     your own manifest; the folder is then packed as it is

  --help                            this text
`;

const PATHS = ['input', 'output', 'manifest'];
const flag = (key) => key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());

function readConfig(file) {
  let config;
  try {
    config = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new SettingsError([e.code === 'ENOENT' ? `The config file does not exist: ${file}` : `The config file cannot be read: ${file} (${e.message})`]);
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new SettingsError([`The config file has to be an object { ... }: ${file}`]);
  // Paths in the file count from the folder of the file, wherever the command is started.
  const from = (p) => (typeof p === 'string' && p ? path.resolve(path.dirname(file), p) : p);
  for (const key of PATHS) if (key in config) config[key] = from(config[key]);
  if (config.icons && typeof config.icons === 'object') for (const key of Object.keys(config.icons)) config.icons[key] = from(config.icons[key]);
  return config;
}

async function main() {
  const options = { help: { type: 'boolean', short: 'h' }, config: { type: 'string', short: 'c' }, capability: { type: 'string', multiple: true }, language: { type: 'string', multiple: true } };
  for (const key of KNOWN) if (!['icons', 'capabilities', 'languages'].includes(key)) options[flag(key)] = { type: 'string' };
  for (const key of Object.keys(ICONS)) options[`icon-${key}`] = { type: 'string' };
  let values;
  try {
    ({ values } = parseArgs({ options, strict: true }));
  } catch (e) {
    throw new SettingsError([`${e.message.split('. ')[0]}. See --help.`]);
  }
  if (values.help || process.argv.length === 2) return console.log(HELP);

  const settings = values.config ? readConfig(values.config) : {};
  for (const key of KNOWN) if (values[flag(key)] !== undefined) settings[key] = values[flag(key)];
  if (values.capability) settings.capabilities = values.capability;
  if (values.language) settings.languages = values.language;
  for (const key of Object.keys(ICONS)) if (values[`icon-${key}`]) settings.icons = { ...settings.icons, [key]: values[`icon-${key}`] };

  const result = await pack(settings);
  for (const w of result.warnings) console.warn(`Note: ${w}`);
  console.log(`${result.output}: ${result.files} files, ${(result.size / 1e6).toFixed(1)} MB. The package is not signed yet.`);
}

main().catch((e) => {
  console.error(e instanceof SettingsError ? e.message : e);
  process.exitCode = 1;
});
