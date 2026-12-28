# Microsoft Store package test (CI): signs a test copy of the .appx with a throwaway certificate,
# installs it, starts it through its app alias with --store-selftest and checks, from outside the
# package, that its registry and file writes reached the real Windows (so tweaks and fixes work in
# the Store version). Removes everything again.
$ErrorActionPreference = 'Stop'
$appx = Get-ChildItem dist\NovaDesk-*-store.appx | Select-Object -First 1
if (-not $appx) { throw 'no Store package in dist' }
Write-Host "Package: $($appx.Name) ($([math]::Round($appx.Length / 1MB)) MB)"
$pw = ConvertTo-SecureString 'novadesk-test' -AsPlainText -Force
$cert = New-SelfSignedCertificate -Type Custom -Subject 'CN=NovaDeskTest' -KeyUsage DigitalSignature -FriendlyName 'NovaDesk Store test' `
  -CertStoreLocation 'Cert:\CurrentUser\My' -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
$pfx = Join-Path $env:RUNNER_TEMP 'novadesk-test.pfx'
Export-PfxCertificate -Cert $cert -FilePath $pfx -Password $pw | Out-Null
Import-PfxCertificate -FilePath $pfx -CertStoreLocation 'Cert:\LocalMachine\TrustedPeople' -Password $pw | Out-Null
$signed = Join-Path $env:RUNNER_TEMP 'novadesk-test.appx'
Copy-Item $appx.FullName $signed -Force
$signtool = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin\*\x64\signtool.exe' | Sort-Object FullName -Descending | Select-Object -First 1
& $signtool.FullName sign /fd SHA256 /f $pfx /p 'novadesk-test' $signed
if ($LASTEXITCODE) { throw 'signing the test copy failed' }

Add-AppxPackage -Path $signed
$pkg = Get-AppxPackage -Name 'NovaDesk.Test'
if (-not $pkg) { throw 'package did not install' }
Write-Host "Installed: $($pkg.PackageFullName)"
try {
  $out = Join-Path $env:RUNNER_TEMP 'NovaDeskStoreTest.json'
  $marker = Join-Path $env:LOCALAPPDATA 'NovaDeskStoreTest.txt'
  Remove-Item $out, $marker -ErrorAction SilentlyContinue
  Remove-Item 'HKCU:\Software\NovaDeskStoreTest' -ErrorAction SilentlyContinue
  $caps = (Get-AppxPackageManifest $pkg).Package.Capabilities.InnerXml
  Write-Host "Capabilities: $caps"
  $m = Get-AppxPackageManifest $pkg
  Write-Host "Properties: $($m.Package.Properties.InnerXml)"
  Write-Host "Package attrs: $($m.Package.Attributes | ForEach-Object { $_.Name + '=' + $_.Value })"
  $alias = Join-Path $env:LOCALAPPDATA 'Microsoft\WindowsApps\novadesk.exe'
  Write-Host "Alias exists: $(Test-Path $alias)"
  $p = Start-Process -FilePath $alias -ArgumentList "--store-selftest=$env:RUNNER_TEMP" -PassThru
  for ($i = 0; $i -lt 60 -and -not (Test-Path $out); $i++) { Start-Sleep 1 }
  if (-not (Test-Path $out)) {
    Write-Host "Launcher exited: $($p.HasExited) code: $($p.ExitCode)"
    Get-Process NovaDesk -ErrorAction SilentlyContinue | Format-Table Id, Path -AutoSize | Out-String | Write-Host
    Get-ChildItem "$env:LOCALAPPDATA\Packages" -Filter 'NovaDesk.Test*' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 20 FullName | Out-String | Write-Host
    Get-WinEvent -LogName 'Microsoft-Windows-AppModel-Runtime/Admin' -MaxEvents 8 -ErrorAction SilentlyContinue | Format-List TimeCreated, Message | Out-String | Write-Host
    throw 'self-test did not report back (the packaged app did not start or crashed)'
  }
  $r = Get-Content $out | ConvertFrom-Json
  Write-Host "Self-test: $(Get-Content $out)"
  if (-not $r.windowsStore) { throw 'app did not run as the Store package (process.windowsStore false)' }
  if (-not $r.reg) { throw 'reg.exe failed inside the package' }
  $fileOk = Test-Path $marker
  $regOk = (Get-ItemProperty 'HKCU:\Software\NovaDeskStoreTest' -ErrorAction SilentlyContinue).ok -eq 'yes'
  $priv = Get-ChildItem "$env:LOCALAPPDATA\Packages" -Recurse -Filter 'NovaDeskStoreTest.txt' -ErrorAction SilentlyContinue | Select-Object -First 1
  Write-Host "Real registry write: $regOk | Real AppData file write: $fileOk | Private copy: $($priv.FullName)"
  $os = Get-CimInstance Win32_OperatingSystem; Write-Host "Windows: $($os.Caption) $($os.BuildNumber)"
  if (-not $regOk) { throw 'registry write from the package did not reach the real registry (virtualized)' }
  if (-not $fileOk) { throw 'file write to AppData went to a private copy (file system virtualization is on)' }
  Write-Host 'PASS Store package: runs as packaged app, real registry and file writes'
} finally {
  Get-Process NovaDesk -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Remove-AppxPackage -Package $pkg.PackageFullName
  Remove-Item 'HKCU:\Software\NovaDeskStoreTest' -ErrorAction SilentlyContinue
  Remove-Item (Join-Path $env:LOCALAPPDATA 'NovaDeskStoreTest.txt') -ErrorAction SilentlyContinue
}
