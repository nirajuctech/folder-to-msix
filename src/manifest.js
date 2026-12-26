'use strict';
/* The AppxManifest.xml of a desktop app that runs with the user's normal rights. */
const { xml } = require('./writer');

const ICON_FILES = { square44: 'Assets/Square44x44Logo.png', square150: 'Assets/Square150x150Logo.png', store: 'Assets/StoreLogo.png', wide310: 'Assets/Wide310x150Logo.png' };
const APP = 'app/'; // the app gets its own folder, so its files cannot clash with those of the package
const win = (p) => xml(p.replace(/\//g, '\\'));

function buildManifest(o) {
  // The schema wants the general capabilities first and the device ones last.
  const of = (prefix) => [...new Set(o.capabilities.filter((c) => c.startsWith(prefix + ':')).map((c) => c.slice(prefix.length + 1)))];
  const capabilities = [
    ...new Set(o.capabilities.filter((c) => !c.includes(':'))),
  ].map((c) => `<Capability Name="${xml(c)}" />`)
    .concat(of('uap').map((c) => `<uap:Capability Name="${xml(c)}" />`))
    .concat([...new Set(['runFullTrust', ...of('rescap')])].map((c) => `<rescap:Capability Name="${xml(c)}" />`))
    .concat(of('device').map((c) => `<DeviceCapability Name="${xml(c)}" />`));
  const tile = o.icons.wide310 ? `>\n        <uap:DefaultTile Wide310x150Logo="${win(ICON_FILES.wide310)}" />\n      </uap:VisualElements>` : ' />';
  return `<?xml version="1.0" encoding="utf-8"?>
<Package
  xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:uap10="http://schemas.microsoft.com/appx/manifest/uap/windows10/10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap uap10 rescap">
  <Identity Name="${xml(o.identityName)}" Publisher="${xml(o.publisher)}" Version="${o.version}" ProcessorArchitecture="${o.architecture}" />
  <Properties>
    <DisplayName>${xml(o.displayName)}</DisplayName>
    <PublisherDisplayName>${xml(o.publisherDisplayName)}</PublisherDisplayName>
    <Description>${xml(o.description)}</Description>
    <Logo>${win(ICON_FILES.store)}</Logo>
  </Properties>
  <Resources>
${o.languages.map((l) => `    <Resource Language="${xml(l)}" />`).join('\n')}
  </Resources>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="${o.minVersion}" MaxVersionTested="${o.maxVersionTested}" />
  </Dependencies>
  <Capabilities>
${capabilities.map((c) => '    ' + c).join('\n')}
  </Capabilities>
  <Applications>
    <Application Id="${xml(o.applicationId)}" Executable="${win(APP + o.executable)}" EntryPoint="Windows.FullTrustApplication"${o.arguments ? ` uap10:Parameters="${xml(o.arguments)}"` : ''}>
      <uap:VisualElements DisplayName="${xml(o.displayName)}" Description="${xml(o.description)}" BackgroundColor="${o.backgroundColor}" Square150x150Logo="${win(ICON_FILES.square150)}" Square44x44Logo="${win(ICON_FILES.square44)}"${tile}
    </Application>
  </Applications>
</Package>
`;
}

module.exports = { buildManifest, ICON_FILES, APP };
