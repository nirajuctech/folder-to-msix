# folder-to-msix

Packs a folder with a Windows app into an MSIX package, on macOS, Linux or Windows. It needs Node.js and nothing else:
no Windows SDK, no virtual machine, no other packages.

It is made for Electron: `electron-builder --win dir` and Electron Forge's `package` leave a folder with the finished
Windows app, and this tool turns that folder into an `.msix` package, the format that the Microsoft Store uses.

[![check](https://github.com/nirajuctech/folder-to-msix/actions/workflows/check.yml/badge.svg)](https://github.com/nirajuctech/folder-to-msix/actions/workflows/check.yml)

> **An early version.** With every change, a workflow packs the example app on macOS and on Linux. A Windows Server 2025
> machine then opens both packages with Microsoft's `makeappx`, signs them with a test certificate, installs them, starts
> the app and removes it again. Not tried so far: handing a package in at the Microsoft Store, ordinary Windows 10 and
> 11 computers, and arm64.

## Install

Node.js 20.15 or newer, or 22.2 or newer. The tool is not on npm yet, so install it from here:

```bash
npm install --save-dev github:nirajuctech/folder-to-msix
npx folder-to-msix --help
```

## A complete example

`examples/electron` holds a small Electron app. Its build tools want Node.js 22.12 or newer.

```bash
git clone https://github.com/nirajuctech/folder-to-msix
cd folder-to-msix/examples/electron
npm ci
npm run folder   # electron-builder makes dist/win-unpacked
npm run msix     # this tool makes dist/Example-App-1.0.0-x64.msix
```

The second step reads `msix.json`:

```json
{
  "input": "dist/win-unpacked",
  "output": "dist/Example-App-1.0.0-x64.msix",
  "identityName": "ExampleCompany.ExampleApp",
  "publisher": "CN=Example Company",
  "publisherDisplayName": "Example Company",
  "version": "1.0.0",
  "displayName": "Example App",
  "description": "A window with one sentence.",
  "executable": "Example App.exe",
  "icons": {
    "square44": "icons/square44.png",
    "square150": "icons/square150.png",
    "store": "icons/store.png"
  }
}
```

Paths count from the folder of the config file. Every setting can also be given on the command line and then wins, for
example `--version 1.0.1`; `--help` lists them all.

From JavaScript:

```js
const { pack } = require('folder-to-msix');
const { output, files, size, warnings } = await pack({ input: 'dist/win-unpacked', output: 'dist/Example.msix' /* ... */ });
```

A wrong setting ends in a `SettingsError` whose `problems` lists everything that needs a change.

### With electron-builder or Electron Forge

- **electron-builder**: `electron-builder --win dir --x64`, then this tool with `dist/win-unpacked` (for arm64
  `dist/win-arm64-unpacked` and `"architecture": "arm64"`).
- **Electron Forge**: `electron-forge package --platform win32 --arch x64`, then this tool with
  `out/<name>-win32-x64`. This one has not been tried yet.

## Settings

| Setting | What it is |
| --- | --- |
| `input` | The folder with the Windows app. |
| `output` | The package to write. |
| `identityName` | The name of the package, 3 to 50 letters, digits, dots and dashes. For the Store: *Package/Identity/Name* in Partner Center. |
| `publisher` | Has to be exactly the subject of the certificate that signs the package. For the Store: *Package/Identity/Publisher*. |
| `publisherDisplayName` | The company name that people see. |
| `version` | Three or four numbers. The Store wants the fourth to be 0. |
| `displayName`, `description` | What people see. |
| `executable` | The program to start, inside `input`. |
| `arguments` | What it is started with. Windows 10 2004 or newer uses this. |
| `architecture` | `x64` (default), `arm64`, `x86` or `neutral`. |
| `icons` | PNG pictures: `square44`, `square150`, `store` (50 x 50) and, if you like, `wide310` (310 x 150). Larger ones of the same shape are fine. |
| `backgroundColor` | `transparent` (default) or a colour such as `#1A73E8`. |
| `capabilities` | For example `["internetClient", "device:microphone", "rescap:broadFileSystemAccess"]`. `runFullTrust` is always added, because a desktop app needs it. |
| `languages` | Default `["en-us"]`. |
| `minVersion`, `maxVersionTested` | Default `10.0.17763.0` (Windows 10 1809) and `10.0.26100.0`. |
| `applicationId` | Default `App`. |
| `manifest` | Your own `AppxManifest.xml`, for everything this list does not cover. The folder is then packed as it is, and only `input`, `output` and `icons` are used besides. |

In the package the app lies in `app\` and the pictures in `Assets\`.

## Signing and installing

The package is **not signed**. The Store signs what you hand in. For everything else sign it yourself:

- on Windows with `signtool sign /fd SHA256 /a Example.msix`;
- on macOS and Linux [osslsigncode](https://github.com/mtrojnar/osslsigncode) 2.7 or newer says it can sign this format.
  Not tried with these packages yet.

To try a package on your own Windows 11 computer without a certificate, add
`, OID.2.25.311729368913984317654407730594956997722=1` to the publisher and run
`Add-AppxPackage Example.msix -AllowUnsigned` as administrator. This is
[Microsoft's way for tests](https://learn.microsoft.com/windows/msix/package/unsigned-package); such a package is not
for handing out.

## Limits

- Not tried at the Microsoft Store yet, see above.
- One app per package; no `.msixbundle`, no signing.
- No `resources.pri`: one picture per icon, not a set for every screen scale, and no translated names.
- Startup tasks, protocols, file types and services need your own `manifest`.
- Files and packages up to 4 GB.
- Links and names that Windows does not allow are refused. Empty folders are left out, and so are `.DS_Store` files.
- The same input gives the same package with the same Node.js version on the same kind of computer. Another Node.js
  version may compress differently; the content is the same.

## Other tools

Read in their documentation or code in December 2026. Look there for the newest state.

| Tool | Runs on | Needs | Good to know |
| --- | --- | --- | --- |
| [nFPM](https://github.com/goreleaser/nfpm) 2.49 | macOS, Linux, Windows | one ready-made program | Also makes MSIX, signs it, and is widely used for other formats. **If you do not need a Node package, look at it first.** |
| [openappx](https://pypi.org/project/openappx/) 0.7 | Linux | Python 3.10 | Packs, signs, bundles and installs; says it is tested on an Xbox. |
| [electron-builder](https://www.electron.build) | Windows, or macOS with Parallels and a Windows VM | Microsoft's tools | AppX in version 26, MSIX in the coming version 27. Not on Linux. |
| [electron-windows-msix](https://github.com/bitdisaster/electron-windows-msix), used by Electron Forge's MSIX maker | Windows | Windows SDK | Signs; can make `resources.pri`. |
| [msixbundle](https://github.com/Choochmeque/msixbundle-rs), used by tauri-windows-bundle | Windows | Windows SDK | Bundles and signs. |
| [MSIX SDK](https://github.com/microsoft/msix-packaging) (`makemsix`) | macOS, Linux, Windows | building it from source | From Microsoft; packing has to be switched on in the build. |

This project is for the case in between: an Electron build on macOS or Linux that has Node.js anyway and should not need
a second toolchain.

## Tests

`npm test` packs small folders and reads the packages back with a separate reader: the sums and sizes of all 64 KB
blocks, content types, manifest, odd names, empty and large files. `test/windows.ps1` does the check on Windows with
Microsoft's tools.

## Licence

MIT, see [LICENSE](LICENSE). Rules and tables from Microsoft's MSIX SDK (MIT) are listed in [NOTICE](NOTICE). This
project has no connection to Microsoft.
