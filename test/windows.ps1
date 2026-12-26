<#
Checks a package on Windows with Microsoft's own tools.

  test\windows.ps1 -Package Example.msix -Sums sums.txt            opens it with makeappx and compares every file
  test\windows.ps1 -Package Example.msix -Install                  signs it with a throwaway certificate, installs it,
                                                                   starts the app and removes everything again

Needs the Windows SDK. -Install needs administrator rights and belongs on a test machine: while it runs, the computer
trusts the test certificate.
#>
param(
  [Parameter(Mandatory)][string]$Package,
  [string]$Sums,
  [switch]$Install,
  [string]$Logs = 'logs'
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force $Logs | Out-Null
$work = Join-Path ([IO.Path]::GetTempPath()) "folder-to-msix-$PID"
New-Item -ItemType Directory -Force $work | Out-Null

function Find-Tool([string]$name) {
  $tool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\$name" -ErrorAction SilentlyContinue |
    Sort-Object { [version]$_.Directory.Parent.Name } | Select-Object -Last 1
  if (-not $tool) { throw "$name was not found. Install the Windows SDK." }
  $tool.FullName
}

function Invoke-Tool([string]$tool, [string]$log, [string[]]$arguments) {
  $ErrorActionPreference = 'Continue'
  & $tool @arguments 2>&1 | ForEach-Object { "$_" } | Out-File -Encoding utf8 (Join-Path $Logs $log)
  if ($LASTEXITCODE) {
    Get-Content (Join-Path $Logs $log) -Tail 30 | Write-Host
    throw "$(Split-Path -Leaf $tool) failed with $LASTEXITCODE"
  }
}

$unpacked = Join-Path $work 'unpacked'
Invoke-Tool (Find-Tool 'makeappx.exe') 'makeappx.txt' @('unpack', '/v', '/o', '/p', $Package, '/d', $unpacked)
Write-Host 'PASS  makeappx opens the package and accepts the manifest and every block'

if ($Sums) {
  $before = Get-Content -Encoding utf8 $Sums
  [Console]::OutputEncoding = [Text.Encoding]::UTF8
  $after = & node (Join-Path $PSScriptRoot 'sums.js') (Join-Path $unpacked 'app')
  $different = Compare-Object $before $after
  if ($different) { $different | Out-String | Write-Host; throw 'The unpacked files are not the ones that were packed.' }
  Write-Host "PASS  all $($before.Count) files are the same as before packing"
}
if (-not $Install) { Remove-Item -Recurse -Force $work; return }

$manifest = ([xml](Get-Content -Raw -Encoding utf8 (Join-Path $unpacked 'AppxManifest.xml'))).Package
$signed = Join-Path $work 'signed.msix'
Copy-Item $Package $signed
$certificate = $null
$app = $null
$running = $null
try {
  $certificate = New-SelfSignedCertificate -Type Custom -Subject $manifest.Identity.Publisher -KeyUsage DigitalSignature `
    -FriendlyName 'folder-to-msix test' -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddDays(1) `
    -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
  $public = Join-Path $work 'test.cer'
  Export-Certificate -Cert $certificate -FilePath $public | Out-Null
  Import-Certificate -FilePath $public -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null
  Invoke-Tool (Find-Tool 'signtool.exe') 'signtool.txt' @('sign', '/fd', 'SHA256', '/s', 'My', '/sha1', $certificate.Thumbprint, $signed)
  Write-Host 'PASS  signtool signs the package'

  Add-AppxPackage -Path $signed
  $app = Get-AppxPackage -Name $manifest.Identity.Name
  if (-not $app) { throw 'The package is not installed.' }
  Write-Host "PASS  Windows installs it: $($app.PackageFullName)"

  Start-Process "shell:AppsFolder\$($app.PackageFamilyName)!$($manifest.Applications.Application.Id)"
  $folders = "$env:LOCALAPPDATA\Packages\$($app.PackageFamilyName)", $env:APPDATA
  $marker = $null
  for ($i = 0; $i -lt 60 -and -not ($running -and $marker); $i++) {
    Start-Sleep -Seconds 1
    $running = Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($app.InstallLocation) }
    $marker = Get-ChildItem $folders -Recurse -Filter started.json -ErrorAction SilentlyContinue | Select-Object -First 1
  }
  if (-not $running) { throw 'The app was not running within a minute.' }
  Write-Host "PASS  the app runs from the installed package ($(@($running).Count) processes)"
  if (-not $marker) { throw 'The app did not open its window within a minute.' }
  $state = Get-Content -Raw $marker.FullName
  Copy-Item $marker.FullName $Logs
  if (-not ($state | ConvertFrom-Json).packaged) { throw "The app does not see that it runs from a package: $state" }
  Write-Host "PASS  the app opened its window and knows that it runs from a package"
}
finally {
  if ($app) {
    Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($app.InstallLocation) } | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2
    Remove-AppxPackage $app.PackageFullName
  }
  Get-WinEvent -LogName 'Microsoft-Windows-AppXDeploymentServer/Operational' -MaxEvents 60 -ErrorAction SilentlyContinue |
    Format-List TimeCreated, LevelDisplayName, Message | Out-File -Encoding utf8 (Join-Path $Logs 'installation.txt')
  if ($certificate) {
    Remove-Item "Cert:\LocalMachine\TrustedPeople\$($certificate.Thumbprint)" -ErrorAction SilentlyContinue
    Remove-Item "Cert:\CurrentUser\My\$($certificate.Thumbprint)" -DeleteKey -ErrorAction SilentlyContinue
  }
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}
if (Get-AppxPackage -Name $manifest.Identity.Name) { throw 'The package is still installed.' }
Write-Host 'PASS  the package was removed again'
