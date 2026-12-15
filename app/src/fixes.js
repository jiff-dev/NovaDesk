// One-click fixes for remote support (Windows). A FIXED list: each fix runs Windows' own tools,
// nothing else can run through here. Output goes to a log file that the app reads while the fix
// runs, so the same code works in the app, in the elevated helper, and in an elevated copy of
// NovaDesk started through a UAC prompt (portable version, no helper).
//
// Log lines: plain text, "@@ND-P <text>" for a progress line that replaces the previous one,
// "@@ND-START" when the fix starts and "@@ND-EXIT <code>" when it's done.

const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');

const SYS32 = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const PS_EXE = () => path.join(SYS32(), 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const SYSDRIVE = () => process.env.SystemDrive || 'C:';

// admin: true = needs admin, 'prefer' = does more as admin but works without, false = runs as the user
// (e.g. restarting Explorer must not start an elevated Explorer)
const FIXES = {
  temp: {
    admin: 'prefer',
    steps: [{ ps: `
$dirs = @($env:TEMP, (Join-Path $env:SystemRoot 'Temp'), (Join-Path $env:LOCALAPPDATA 'Microsoft\\Windows\\INetCache'), (Join-Path $env:LOCALAPPDATA 'CrashDumps'), (Join-Path $env:ProgramData 'Microsoft\\Windows\\WER\\ReportArchive'), (Join-Path $env:ProgramData 'Microsoft\\Windows\\WER\\ReportQueue'))
$total = 0
foreach ($d in ($dirs | Select-Object -Unique)) {
  if (-not $d -or -not (Test-Path -LiteralPath $d)) { continue }
  $freed = 0
  foreach ($it in @(Get-ChildItem -LiteralPath $d -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne 'NovaDesk' })) {
    $size = if ($it.PSIsContainer) { (Get-ChildItem -LiteralPath $it.FullName -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum } else { $it.Length }
    Remove-Item -LiteralPath $it.FullName -Recurse -Force -ErrorAction SilentlyContinue
    if (-not (Test-Path -LiteralPath $it.FullName)) { $freed += [int64]$size }
  }
  $total += $freed
  Write-Output ('{0}: {1}' -f $d, (Format-NdSize $freed))
}
Write-Output ('Done. Freed {0}.' -f (Format-NdSize $total))` }],
  },
  recycle: {
    admin: false,
    steps: [{ ps: `
$bin = (New-Object -ComObject Shell.Application).NameSpace(10)
$items = @($bin.Items())
$size = 0; foreach ($i in $items) { $size += [int64]$i.Size }
Clear-RecycleBin -Force -ErrorAction SilentlyContinue
Write-Output ('Done. Emptied {0} item(s), {1}.' -f $items.Count, (Format-NdSize $size))` }],
  },
  dns: { admin: false, steps: [{ exe: () => path.join(SYS32(), 'ipconfig.exe'), args: ['/flushdns'] }] },
  explorer: {
    admin: false,
    steps: [{ ps: `
Get-Process explorer -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2
if (-not (Get-Process explorer -ErrorAction SilentlyContinue)) { Start-Process explorer.exe }
Write-Output 'Done. Windows Explorer restarted.'` }],
  },
  power: {
    admin: false,
    steps: [{ ps: `
powercfg /setactive SCHEME_MIN 2>$null
if ($LASTEXITCODE -ne 0) {
  $out = powercfg /duplicatescheme SCHEME_MIN 2>$null | Out-String
  if ($out -match '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})') { powercfg /setactive $Matches[1] 2>$null }
}
$now = (powercfg /getactivescheme | Out-String).Trim()
if ($now -match '\\((.+)\\)') { $now = $Matches[1] }
Write-Output ('Done. Power plan: ' + $now)` }],
  },
  restorepoint: {
    admin: true,
    steps: [{ ps: `
$k = 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\SystemRestore'
$old = (Get-ItemProperty -LiteralPath $k -Name SystemRestorePointCreationFrequency -ErrorAction SilentlyContinue).SystemRestorePointCreationFrequency
New-ItemProperty -LiteralPath $k -Name SystemRestorePointCreationFrequency -PropertyType DWord -Value 0 -Force | Out-Null
try {
  Write-Output 'Creating a restore point...'
  Checkpoint-Computer -Description 'NovaDesk remote support' -RestorePointType MODIFY_SETTINGS -ErrorAction Stop
  Write-Output 'Done. Restore point created: you can undo changes made today from System Restore.'
} catch {
  Write-Output ('Could not create a restore point: ' + $_.Exception.Message)
  Write-Output 'If System Restore is turned off, turn it on in System Properties > System Protection.'
  $fail = $true
} finally {
  if ($null -eq $old) { Remove-ItemProperty -LiteralPath $k -Name SystemRestorePointCreationFrequency -ErrorAction SilentlyContinue }
  else { New-ItemProperty -LiteralPath $k -Name SystemRestorePointCreationFrequency -PropertyType DWord -Value $old -Force | Out-Null }
}
if ($fail) { exit 1 }` }],
  },
  sfc: { admin: true, steps: [{ exe: () => path.join(SYS32(), 'sfc.exe'), args: ['/scannow'], utf16: true }] },
  dism: { admin: true, steps: [{ exe: () => path.join(SYS32(), 'Dism.exe'), args: ['/Online', '/Cleanup-Image', '/RestoreHealth'] }] },
  chkdsk: { admin: true, steps: [{ exe: () => path.join(SYS32(), 'chkdsk.exe'), args: () => [SYSDRIVE(), '/scan'] }] },
  network: {
    admin: true,
    steps: [
      { exe: () => path.join(SYS32(), 'netsh.exe'), args: ['winsock', 'reset'], anyCode: true },
      { exe: () => path.join(SYS32(), 'netsh.exe'), args: ['int', 'ip', 'reset'], anyCode: true },
      { exe: () => path.join(SYS32(), 'ipconfig.exe'), args: ['/flushdns'] },
      { ps: "Write-Output 'Done. Restart the PC to finish resetting the network.'" },
    ],
  },
  spooler: {
    admin: true,
    steps: [{ ps: `
Stop-Service -Name Spooler -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1
$d = Join-Path $env:SystemRoot 'System32\\spool\\PRINTERS'
$n = @(Get-ChildItem -LiteralPath $d -Force -ErrorAction SilentlyContinue).Count
Remove-Item -Path (Join-Path $d '*') -Force -Recurse -ErrorAction SilentlyContinue
Start-Service -Name Spooler -ErrorAction SilentlyContinue
if ((Get-Service -Name Spooler).Status -eq 'Running') { Write-Output ('Done. Removed {0} stuck print job file(s) and restarted printing.' -f $n) }
else { Write-Output 'The print service did not start again. Check Services.'; exit 1 }` }],
  },
  wupdate: {
    admin: true,
    steps: [{ ps: `
$svc = 'wuauserv', 'bits', 'cryptsvc'
foreach ($s in $svc) { Stop-Service -Name $s -Force -ErrorAction SilentlyContinue }
$d = Join-Path $env:SystemRoot 'SoftwareDistribution\\Download'
$size = (Get-ChildItem -LiteralPath $d -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
Remove-Item -Path (Join-Path $d '*') -Recurse -Force -ErrorAction SilentlyContinue
foreach ($s in $svc) { Start-Service -Name $s -ErrorAction SilentlyContinue }
Write-Output ('Done. Cleared {0} of update downloads and restarted Windows Update.' -f (Format-NdSize $size))` }],
  },
  time: {
    admin: true,
    steps: [{ ps: `
Start-Service -Name w32time -ErrorAction SilentlyContinue
w32tm /resync /force
Write-Output ('Done. The clock now says ' + (Get-Date).ToString('g'))` }],
  },
  // ---- added in 1.0.19
  audio: {
    admin: true,
    steps: [{ ps: `
$st = (Get-Service -Name Audiosrv -ErrorAction SilentlyContinue)
if (-not $st) { Write-Output 'The Windows Audio service is missing on this PC.'; exit 1 }
Write-Output 'Restarting Windows Audio...'
Restart-Service -Name AudioEndpointBuilder -Force -ErrorAction SilentlyContinue
Restart-Service -Name Audiosrv -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1
Start-Service -Name Audiosrv -ErrorAction SilentlyContinue
if ((Get-Service -Name Audiosrv).Status -eq 'Running') { Write-Output 'Done. Sound restarted. Play something to check it.' }
else { Write-Output 'Windows Audio did not start again. Check Services.'; exit 1 }` }],
  },
  search: {
    admin: true,
    steps: [{ ps: `
$s = Get-Service -Name WSearch -ErrorAction SilentlyContinue
if (-not $s) { Write-Output 'Windows Search is not installed on this PC.'; exit 1 }
if ($s.StartType -eq 'Disabled') { Write-Output 'Windows Search is turned off on this PC (the service is disabled).'; exit 1 }
Restart-Service -Name WSearch -Force -ErrorAction SilentlyContinue
Get-Process -Name SearchHost, SearchApp, SearchUI -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1
if ((Get-Service -Name WSearch).Status -eq 'Running') { Write-Output 'Done. Windows Search restarted. The Start menu search opens fresh.' }
else { Write-Output 'Windows Search did not start again. Check Services.'; exit 1 }` }],
  },
  iconcache: {
    admin: false,
    steps: [{ ps: `
$dir = Join-Path $env:LOCALAPPDATA 'Microsoft\\Windows\\Explorer'
$files = @(Get-ChildItem -LiteralPath $dir -Force -Filter '*cache*.db' -ErrorAction SilentlyContinue) + @(Get-Item -LiteralPath (Join-Path $env:LOCALAPPDATA 'IconCache.db') -Force -ErrorAction SilentlyContinue)
Get-Process explorer -ErrorAction SilentlyContinue | Stop-Process -Force
$n = 0
for ($try = 0; $try -lt 3; $try++) {
  foreach ($f in $files) { if ($f -and (Test-Path -LiteralPath $f.FullName)) { Remove-Item -LiteralPath $f.FullName -Force -ErrorAction SilentlyContinue; if (-not (Test-Path -LiteralPath $f.FullName)) { $n++ } } }
  Start-Sleep -Milliseconds 300
}
Start-Sleep -Seconds 2
if (-not (Get-Process explorer -ErrorAction SilentlyContinue)) { Start-Process explorer.exe }
Write-Output ('Done. Removed {0} cache file(s). Icons and thumbnails are drawn again as folders open.' -f $n)` }],
  },
  browsers: {
    admin: false,
    steps: [{ ps: `
$sets = [ordered]@{
  'Google Chrome' = @{ root = (Join-Path $env:LOCALAPPDATA 'Google\\Chrome\\User Data'); proc = 'chrome'; dirs = @('Cache', 'Code Cache', 'GPUCache') }
  'Microsoft Edge' = @{ root = (Join-Path $env:LOCALAPPDATA 'Microsoft\\Edge\\User Data'); proc = 'msedge'; dirs = @('Cache', 'Code Cache', 'GPUCache') }
  'Brave' = @{ root = (Join-Path $env:LOCALAPPDATA 'BraveSoftware\\Brave-Browser\\User Data'); proc = 'brave'; dirs = @('Cache', 'Code Cache', 'GPUCache') }
  'Opera' = @{ root = (Join-Path $env:LOCALAPPDATA 'Opera Software'); proc = 'opera'; dirs = @('Cache', 'Code Cache', 'GPUCache') }
  'Firefox' = @{ root = (Join-Path $env:LOCALAPPDATA 'Mozilla\\Firefox\\Profiles'); proc = 'firefox'; dirs = @('cache2', 'startupCache') }
}
$total = 0; $any = $false; $open = @()
foreach ($name in $sets.Keys) {
  $b = $sets[$name]
  if (-not (Test-Path -LiteralPath $b.root)) { continue }
  $any = $true
  if (Get-Process -Name $b.proc -ErrorAction SilentlyContinue) { $open += $name }
  $freed = 0
  foreach ($p in @(Get-ChildItem -LiteralPath $b.root -Directory -Force -ErrorAction SilentlyContinue) + @(Get-Item -LiteralPath $b.root -Force)) {
    foreach ($c in $b.dirs) {
      $d = Join-Path $p.FullName $c
      if (-not (Test-Path -LiteralPath $d)) { continue }
      foreach ($f in @(Get-ChildItem -LiteralPath $d -Recurse -Force -File -ErrorAction SilentlyContinue)) {
        $len = $f.Length
        Remove-Item -LiteralPath $f.FullName -Force -ErrorAction SilentlyContinue
        if (-not (Test-Path -LiteralPath $f.FullName)) { $freed += [int64]$len }
      }
    }
  }
  $total += $freed
  Write-Output ('{0}: {1}' -f $name, (Format-NdSize $freed))
}
if (-not $any) { Write-Output 'No Chrome, Edge, Brave, Opera or Firefox found for this user.'; exit 0 }
if ($open.Count) { Write-Output ('Still open, so some files were skipped: ' + ($open -join ', ') + '. Close them and run this again for a full clean.') }
Write-Output ('Done. Freed {0}. Passwords, cookies and history were not touched.' -f (Format-NdSize $total))` }],
  },
  teams: {
    admin: false,
    steps: [{ ps: `
$new = Join-Path $env:LOCALAPPDATA 'Packages\\MSTeams_8wekyb3d8bbwe\\LocalCache\\Microsoft\\MSTeams'
$old = Join-Path $env:APPDATA 'Microsoft\\Teams'
if (-not (Test-Path -LiteralPath $new) -and -not (Test-Path -LiteralPath $old)) { Write-Output 'Microsoft Teams is not set up for this user.'; exit 0 }
Get-Process -Name ms-teams, Teams -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2
$total = 0
foreach ($d in @($new, $old)) {
  if (-not (Test-Path -LiteralPath $d)) { continue }
  $size = (Get-ChildItem -LiteralPath $d -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
  Get-ChildItem -LiteralPath $d -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
  $left = (Get-ChildItem -LiteralPath $d -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
  $total += [int64]$size - [int64]$left
}
Write-Output ('Done. Cleared {0} of Teams cache. Open Teams again; it may ask to sign in.' -f (Format-NdSize $total))` }],
  },
  onedrive: {
    admin: false,
    steps: [{ ps: `
$exe = @((Join-Path $env:LOCALAPPDATA 'Microsoft\\OneDrive\\OneDrive.exe'), (Join-Path $env:ProgramFiles 'Microsoft OneDrive\\OneDrive.exe'), (Join-Path \${env:ProgramFiles(x86)} 'Microsoft OneDrive\\OneDrive.exe')) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
if (-not $exe) { Write-Output 'OneDrive is not installed for this user.'; exit 0 }
Write-Output 'Resetting OneDrive. Files stay where they are; OneDrive checks them all again.'
Start-Process -FilePath $exe -ArgumentList '/reset'
for ($i = 0; $i -lt 30 -and (Get-Process -Name OneDrive -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Seconds 2 }
Start-Sleep -Seconds 5
if (-not (Get-Process -Name OneDrive -ErrorAction SilentlyContinue)) { Start-Process -FilePath $exe; Start-Sleep -Seconds 3 }
if (Get-Process -Name OneDrive -ErrorAction SilentlyContinue) { Write-Output 'Done. OneDrive started again and is syncing from scratch. That can take a while.' }
else { Write-Output 'OneDrive was reset. Open it from the Start menu to start syncing again.' }` }],
  },
  store: {
    admin: false,
    steps: [{ ps: `
$exe = Join-Path $env:SystemRoot 'System32\\wsreset.exe'
if (-not (Test-Path -LiteralPath $exe)) { Write-Output 'The Microsoft Store reset tool is missing on this PC.'; exit 1 }
Write-Output 'Clearing the Microsoft Store cache...'
$p = Start-Process -FilePath $exe -PassThru
if (-not $p.WaitForExit(120000)) { Write-Output 'Still working after 2 minutes; the Store opens by itself when it is done.'; exit 0 }
Write-Output 'Done. The Store cache was cleared and the Store opened.'` }],
  },
  winget: {
    admin: 'prefer',
    steps: [{ ps: `
$wg = Get-Command winget.exe -ErrorAction SilentlyContinue
if (-not $wg) { $p = Join-Path $env:LOCALAPPDATA 'Microsoft\\WindowsApps\\winget.exe'; if (Test-Path -LiteralPath $p) { $wg = Get-Item -LiteralPath $p } }
if (-not $wg) { Write-Output 'winget is not on this PC. Install "App Installer" from the Microsoft Store, then try again.'; exit 1 }
$exe = if ($wg.Source) { $wg.Source } else { $wg.FullName }
Write-Output 'Looking for app updates...'
& $exe upgrade --all --silent --disable-interactivity --accept-source-agreements --accept-package-agreements 2>&1 | ForEach-Object { "$_" }
$code = $LASTEXITCODE
if ($code -eq 0 -or $code -eq -1978335189) { Write-Output 'Done. Apps are up to date.'; exit 0 }
Write-Output ('Finished, but some apps could not be updated (code {0}). The list above says which.' -f $code)
exit 1` }],
  },
  wucheck: {
    admin: 'prefer',
    steps: [{ ps: `
Write-Output 'Asking Windows Update what is available. This can take a few minutes...'
try {
  $s = New-Object -ComObject Microsoft.Update.Session
  $r = $s.CreateUpdateSearcher().Search("IsInstalled=0 and IsHidden=0")
} catch { Write-Output ('Windows Update did not answer: ' + $_.Exception.Message); exit 1 }
if ($r.Updates.Count -eq 0) { Write-Output 'Done. Windows is up to date.'; exit 0 }
Write-Output ('{0} update(s) available:' -f $r.Updates.Count)
foreach ($u in $r.Updates) { $mb = [math]::Round($u.MaxDownloadSize / 1MB); Write-Output (' - ' + $u.Title + $(if ($mb -gt 0) { ' (' + $mb + ' MB)' })) }
Write-Output 'Done. Install them from Settings > Windows Update.'` }],
  },
  winsxs: { admin: true, steps: [{ exe: () => path.join(SYS32(), 'Dism.exe'), args: ['/Online', '/Cleanup-Image', '/StartComponentCleanup'] }] },
  docache: {
    admin: true,
    steps: [{ ps: `
$d = Join-Path $env:SystemRoot 'ServiceProfiles\\NetworkService\\AppData\\Local\\Microsoft\\Windows\\DeliveryOptimization\\Cache'
$size = (Get-ChildItem -LiteralPath $d -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
if (Get-Command Delete-DeliveryOptimizationCache -ErrorAction SilentlyContinue) { Delete-DeliveryOptimizationCache -Force -ErrorAction SilentlyContinue }
else { Stop-Service -Name DoSvc -Force -ErrorAction SilentlyContinue; Remove-Item -Path (Join-Path $d '*') -Recurse -Force -ErrorAction SilentlyContinue; Start-Service -Name DoSvc -ErrorAction SilentlyContinue }
$left = (Get-ChildItem -LiteralPath $d -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
Write-Output ('Done. Freed {0} of downloaded update pieces.' -f (Format-NdSize ([int64]$size - [int64]$left)))` }],
  },
  optimize: {
    admin: true,
    steps: [{ ps: `
$media = (Get-PhysicalDisk -ErrorAction SilentlyContinue | Where-Object { $_.DeviceId -eq ((Get-Partition -DriveLetter ($env:SystemDrive.TrimEnd(':')) -ErrorAction SilentlyContinue).DiskNumber) }).MediaType
Write-Output ('Optimizing {0} ({1})...' -f $env:SystemDrive, $(if ($media) { $media } else { 'drive' }))
Optimize-Volume -DriveLetter ($env:SystemDrive.TrimEnd(':')) -Verbose -ErrorAction Stop 4>&1 | ForEach-Object { $_.ToString() }
Write-Output 'Done. The drive is optimized (TRIM for SSDs, defragment for hard drives).'` }],
  },
  defender: {
    admin: true,
    steps: [{ ps: `
$before = @(Get-MpThreatDetection -ErrorAction SilentlyContinue).Count
Write-Output 'Microsoft Defender quick scan started. This takes a few minutes...'
try { Start-MpScan -ScanType QuickScan -ErrorAction Stop }
catch { Write-Output ('Could not scan: ' + $_.Exception.Message); Write-Output 'Another antivirus may be in charge on this PC.'; exit 1 }
$found = @(Get-MpThreatDetection -ErrorAction SilentlyContinue).Count - $before
if ($found -gt 0) { Write-Output ('Found {0} threat(s). Open Windows Security to review them.' -f $found); exit 2 }
Write-Output 'Done. No threats found.'` }],
  },
};

// ---------------------------------------------------------------- tweaks
// Windows settings a technician switches on or off (Tweaks tab). Each tweak becomes two fixed fixes,
// tw-<id>-on and tw-<id>-off, that run like any other fix; TWEAKS_READ_PS reads them all at once.
// explorer: File Explorer restarts after the change (the taskbar blinks once). win11: Windows 11 only.
// Settings in HKCU run as the person at the PC (admin: false), so an elevated helper never restarts
// Explorer as admin.
const TW_PS = `
$adv = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced'
$exp = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer'
$pers = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'
$cdm = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager'
$srch = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Search'
$pol = 'HKCU:\\Software\\Policies\\Microsoft\\Windows\\Explorer'
$clsid = 'HKCU:\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}'
$adinfo = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\AdvertisingInfo'
$upe = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\UserProfileEngagement'
$mouse = 'HKCU:\\Control Panel\\Mouse'
$sticky = 'HKCU:\\Control Panel\\Accessibility\\StickyKeys'
$gamebar = 'HKCU:\\Software\\Microsoft\\GameBar'
$gcs = 'HKCU:\\System\\GameConfigStore'
$dvr = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR'
$serial = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Serialize'
$pw = 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Power'
$sm = 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power'
$cdmVals = 'SubscribedContent-338387Enabled', 'SubscribedContent-338388Enabled', 'SubscribedContent-338389Enabled', 'SubscribedContent-310093Enabled', 'SubscribedContent-338393Enabled', 'SubscribedContent-353694Enabled', 'SubscribedContent-353696Enabled', 'SystemPaneSuggestionsEnabled', 'SilentInstalledAppsEnabled', 'SoftLandingEnabled', 'RotatingLockScreenOverlayEnabled'
function Get-NdReg($path, $name, $default) { $v = (Get-ItemProperty -LiteralPath $path -Name $name -ErrorAction SilentlyContinue).$name; if ($null -eq $v) { $default } else { $v } }
function Set-NdReg($path, $name, $value, $type = 'DWord') {
  if (-not (Test-Path -LiteralPath $path)) { New-Item -Path $path -Force -ErrorAction Stop | Out-Null }
  New-ItemProperty -LiteralPath $path -Name $name -PropertyType $type -Value $value -Force -ErrorAction Stop | Out-Null
}
function Clear-NdReg($path, $name) { Remove-ItemProperty -LiteralPath $path -Name $name -Force -ErrorAction SilentlyContinue }
function Get-NdHibernate { [int](Get-NdReg $pw HibernateEnabled (Get-NdReg $pw HibernateEnabledDefault 0)) -eq 1 }
function Use-NdSpi { try { if (-not ('Nd.Spi' -as [type])) { Add-Type -Namespace Nd -Name Spi -ErrorAction Stop -MemberDefinition '[DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint a, uint b, int[] c, uint d); [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr h, uint m, UIntPtr w, string l, uint f, uint t, out UIntPtr r);' }; $true } catch { $false } }
function Send-NdChange($area) { if (Use-NdSpi) { $r = [UIntPtr]::Zero; [void][Nd.Spi]::SendMessageTimeout([IntPtr]0xffff, 0x1A, [UIntPtr]::Zero, $area, 2, 3000, [ref]$r) } }
function Set-NdMouse([int]$t1, [int]$t2, [int]$speed) {
  Set-NdReg $mouse MouseThreshold1 ([string]$t1) String
  Set-NdReg $mouse MouseThreshold2 ([string]$t2) String
  Set-NdReg $mouse MouseSpeed ([string]$speed) String
  if (Use-NdSpi) { [void][Nd.Spi]::SystemParametersInfo(4, 0, [int[]]($t1, $t2, $speed), 3) }
}
function Set-NdSticky([bool]$on) {
  $f = [int](Get-NdReg $sticky Flags '510')
  if ($on -and -not ($f -band 4)) { $f += 4 } elseif (-not $on -and ($f -band 4)) { $f -= 4 }
  Set-NdReg $sticky Flags ([string]$f) String
  if (Use-NdSpi) {
    $a = [int[]](8, 0)
    if ([Nd.Spi]::SystemParametersInfo(0x3A, 8, $a, 0)) {
      if ($on -and -not ($a[1] -band 4)) { $a[1] += 4 } elseif (-not $on -and ($a[1] -band 4)) { $a[1] -= 4 }
      [void][Nd.Spi]::SystemParametersInfo(0x3B, 8, $a, 3)
    }
  }
}
function Restart-NdExplorer {
  Get-Process explorer -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep -Seconds 2
  if (-not (Get-Process explorer -ErrorAction SilentlyContinue)) { Start-Process explorer.exe }
}
`;
const TWEAKS = {
  ext: { explorer: true, read: '(Get-NdReg $adv HideFileExt 1) -eq 0', on: 'Set-NdReg $adv HideFileExt 0', off: 'Set-NdReg $adv HideFileExt 1' },
  hidden: { explorer: true, read: '(Get-NdReg $adv Hidden 2) -eq 1', on: 'Set-NdReg $adv Hidden 1', off: 'Set-NdReg $adv Hidden 2' },
  launchto: { explorer: true, read: '(Get-NdReg $adv LaunchTo 2) -eq 1', on: 'Set-NdReg $adv LaunchTo 1', off: 'Clear-NdReg $adv LaunchTo' },
  compact: { explorer: true, win11: true, read: '(Get-NdReg $adv UseCompactMode 0) -eq 1', on: 'Set-NdReg $adv UseCompactMode 1', off: 'Set-NdReg $adv UseCompactMode 0' },
  classicmenu: {
    explorer: true, win11: true,
    read: 'Test-Path -LiteralPath "$clsid\\InprocServer32"',
    on: "& reg.exe add 'HKCU\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32' /ve /f | Out-Null; if ($LASTEXITCODE) { throw 'Could not change the setting.' }",
    off: 'Remove-Item -LiteralPath $clsid -Recurse -Force -ErrorAction SilentlyContinue',
  },
  taskleft: { explorer: true, win11: true, read: '(Get-NdReg $adv TaskbarAl 1) -eq 0', on: 'Set-NdReg $adv TaskbarAl 0', off: 'Set-NdReg $adv TaskbarAl 1' },
  taskview: { explorer: true, read: '(Get-NdReg $adv ShowTaskViewButton 1) -ne 0', on: 'Set-NdReg $adv ShowTaskViewButton 1', off: 'Set-NdReg $adv ShowTaskViewButton 0' },
  // Windows 11 before 23H2 has no seconds on the clock
  seconds: { explorer: true, noBuilds: [22000, 22631], read: '(Get-NdReg $adv ShowSecondsInSystemClock 0) -eq 1', on: 'Set-NdReg $adv ShowSecondsInSystemClock 1', off: 'Set-NdReg $adv ShowSecondsInSystemClock 0' },
  endtask: {
    explorer: true, minBuild: 22631,
    read: '(Get-NdReg "$adv\\TaskbarDeveloperSettings" TaskbarEndTask 0) -eq 1',
    on: 'Set-NdReg "$adv\\TaskbarDeveloperSettings" TaskbarEndTask 1', off: 'Set-NdReg "$adv\\TaskbarDeveloperSettings" TaskbarEndTask 0',
  },
  // the policy key needs admin: as admin both are set, without it only the per-user switch
  bing: {
    admin: 'prefer', search: true,
    read: '-not (((Get-NdReg $srch BingSearchEnabled 1) -eq 0) -or ((Get-NdReg $pol DisableSearchBoxSuggestions 0) -eq 1))',
    on: 'Set-NdReg $srch BingSearchEnabled 1; Clear-NdReg $pol DisableSearchBoxSuggestions',
    off: "Set-NdReg $srch BingSearchEnabled 0; Set-NdReg $srch CortanaConsent 0; try { Set-NdReg $pol DisableSearchBoxSuggestions 1 } catch { Write-Output 'Turned off for this user. Without admin, newer Windows 11 versions may still show some web results.' }",
  },
  dark: {
    read: '(Get-NdReg $pers AppsUseLightTheme 1) -eq 0',
    on: "Set-NdReg $pers AppsUseLightTheme 0; Set-NdReg $pers SystemUsesLightTheme 0; Send-NdChange 'ImmersiveColorSet'",
    off: "Set-NdReg $pers AppsUseLightTheme 1; Set-NdReg $pers SystemUsesLightTheme 1; Send-NdChange 'ImmersiveColorSet'",
  },
  transparency: { read: '(Get-NdReg $pers EnableTransparency 1) -ne 0', on: "Set-NdReg $pers EnableTransparency 1; Send-NdChange 'ImmersiveColorSet'", off: "Set-NdReg $pers EnableTransparency 0; Send-NdChange 'ImmersiveColorSet'" },
  tips: {
    explorer: true,
    read: "-not (((Get-NdReg $cdm 'SubscribedContent-338389Enabled' 1) -eq 0) -and ((Get-NdReg $cdm SystemPaneSuggestionsEnabled 1) -eq 0))",
    on: 'foreach ($n in $cdmVals) { Set-NdReg $cdm $n 1 }; Set-NdReg $adv Start_IrisRecommendations 1; Set-NdReg $adv ShowSyncProviderNotifications 1; Set-NdReg $upe ScoobeSystemSettingEnabled 1',
    off: 'foreach ($n in $cdmVals) { Set-NdReg $cdm $n 0 }; Set-NdReg $adv Start_IrisRecommendations 0; Set-NdReg $adv ShowSyncProviderNotifications 0; Set-NdReg $upe ScoobeSystemSettingEnabled 0',
  },
  adid: { read: '(Get-NdReg $adinfo Enabled 1) -ne 0', on: 'Set-NdReg $adinfo Enabled 1', off: 'Set-NdReg $adinfo Enabled 0' },
  recent: { explorer: true, read: '(Get-NdReg $exp ShowRecent 1) -ne 0', on: 'Set-NdReg $exp ShowRecent 1; Set-NdReg $exp ShowFrequent 1', off: 'Set-NdReg $exp ShowRecent 0; Set-NdReg $exp ShowFrequent 0' },
  mouseaccel: { read: "[string](Get-NdReg $mouse MouseSpeed '1') -ne '0'", on: 'Set-NdMouse 6 10 1', off: 'Set-NdMouse 0 0 0' },
  stickykeys: { read: "([int](Get-NdReg $sticky Flags '510') -band 4) -ne 0", on: 'Set-NdSticky $true', off: 'Set-NdSticky $false' },
  gamemode: { read: '(Get-NdReg $gamebar AutoGameModeEnabled 1) -ne 0', on: 'Set-NdReg $gamebar AutoGameModeEnabled 1; Set-NdReg $gamebar AllowAutoGameMode 1', off: 'Set-NdReg $gamebar AutoGameModeEnabled 0; Set-NdReg $gamebar AllowAutoGameMode 0' },
  gamedvr: {
    read: '((Get-NdReg $gcs GameDVR_Enabled 1) -ne 0) -and ((Get-NdReg $dvr AppCaptureEnabled 1) -ne 0)',
    on: 'Set-NdReg $gcs GameDVR_Enabled 1; Set-NdReg $dvr AppCaptureEnabled 1',
    off: 'Set-NdReg $gcs GameDVR_Enabled 0; Set-NdReg $dvr AppCaptureEnabled 0; Set-NdReg $dvr HistoricalCaptureEnabled 0',
  },
  startupdelay: { read: '(Get-NdReg $serial StartupDelayInMSec 1) -ne 0', on: 'Clear-NdReg $serial StartupDelayInMSec; Clear-NdReg $serial WaitForIdleState', off: 'Set-NdReg $serial StartupDelayInMSec 0; Set-NdReg $serial WaitForIdleState 0' },
  hibernate: {
    admin: true, says: true,
    read: 'Get-NdHibernate',
    on: "& powercfg.exe /hibernate on; if ($LASTEXITCODE) { Write-Output 'Windows could not turn hibernation on. This PC may not support it.'; exit 1 }; Write-Output 'Done. Hibernation is on.'",
    off: "$h = (Get-Item -LiteralPath (Join-Path $env:SystemDrive 'hiberfil.sys') -Force -ErrorAction SilentlyContinue).Length; & powercfg.exe /hibernate off; if ($LASTEXITCODE) { Write-Output 'Windows could not turn hibernation off.'; exit 1 }; Write-Output ('Done. Hibernation is off. Freed {0} (hiberfil.sys).' -f (Format-NdSize $h))",
  },
  faststartup: {
    admin: true,
    read: '((Get-NdReg $sm HiberbootEnabled 0) -eq 1) -and (Get-NdHibernate)',
    on: "if (-not (Get-NdHibernate)) { & powercfg.exe /hibernate on; if ($LASTEXITCODE) { Write-Output 'Fast startup needs hibernation, and this PC could not turn it on.'; exit 1 } }; Set-NdReg $sm HiberbootEnabled 1",
    off: 'Set-NdReg $sm HiberbootEnabled 0',
  },
};
for (const [id, t] of Object.entries(TWEAKS)) {
  for (const on of [true, false]) {
    const end = [t.explorer && 'Restart-NdExplorer',
      t.search && 'Get-Process -Name SearchHost, SearchApp, SearchUI -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue',
      !t.says && `Write-Output 'Done. Turned ${on ? 'on' : 'off'}${t.explorer ? '; File Explorer restarted' : ''}.'`].filter(Boolean).join('\n');
    FIXES[`tw-${id}-${on ? 'on' : 'off'}`] = { admin: t.admin || false, tweak: id, steps: [{ ps: TW_PS + (on ? t.on : t.off) + '\n' + end }] };
  }
}
// One script that reads every tweak: { build, states: { id: true | false | null } }
const TWEAKS_READ_PS = TW_PS + '$s = [ordered]@{}\n' +
  Object.entries(TWEAKS).map(([id, t]) => `try { $s['${id}'] = [bool](${t.read}) } catch { $s['${id}'] = $null }`).join('\n') +
  "\n[ordered]@{ build = [int](Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion').CurrentBuildNumber; states = $s } | ConvertTo-Json -Compress -Depth 3";

const PS_PREFIX = "$ErrorActionPreference = 'Continue'; $ProgressPreference = 'SilentlyContinue'; [Console]::OutputEncoding = [Text.Encoding]::UTF8\n" +
  "function Format-NdSize([double]$b) { if ($b -ge 1GB) { '{0:N1} GB' -f ($b / 1GB) } else { '{0:N1} MB' -f ($b / 1MB) } }\n";
const LOG_RE = /[\\/]NovaDesk[\\/]fixes[\\/][0-9a-f]{16}\.log$/i;

// Splits a stream of output into lines; text between carriage returns (no newline) is progress.
function splitter(onLine, onProgress) {
  let pend = '';
  return {
    push(chunk) {
      pend += chunk;
      let m;
      while ((m = /\r\n|\n/.exec(pend))) {
        const line = pend.slice(0, m.index);
        pend = pend.slice(m.index + m[0].length);
        const last = line.split('\r').map((s) => s.trim()).filter(Boolean).pop();
        if (last) onLine(last);
      }
      const k = pend.lastIndexOf('\r');
      if (k >= 0 && k < pend.length - 1) {
        const last = pend.slice(0, k).split('\r').map((s) => s.trim()).filter(Boolean).pop();
        pend = pend.slice(k + 1);
        if (last) onProgress(last);
      }
    },
    end() { const last = pend.split('\r').map((s) => s.trim()).filter(Boolean).pop(); pend = ''; if (last) onLine(last); },
  };
}

// Runs a fix, writing its output to `log`. Returns { stop() }.
function runFix(id, log, { onDone } = {}) {
  const def = FIXES[id];
  const write = (s) => { try { fs.appendFileSync(log, s + '\n'); } catch {} };
  if (!def || !LOG_RE.test(String(log))) { write('Unknown fix'); write('@@ND-EXIT 1'); onDone?.(1); return { stop() {} }; }
  write('@@ND-START');
  let child = null, stopped = false, code = 0, lastP = 0, lastPText = '';
  const progress = (t) => {
    const now = Date.now();
    if (t === lastPText || (now - lastP < 400 && !/100(\.0)?\s*%/.test(t))) return;
    lastP = now; lastPText = t;
    write('@@ND-P ' + t);
  };
  const stopFile = log + '.stop';
  const stopWatch = setInterval(() => { if (fs.existsSync(stopFile)) api.stop(); }, 1000);
  const api = {
    stop() {
      if (stopped) return;
      stopped = true;
      if (child?.pid) {
        if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
        else try { child.kill(); } catch {}
      }
    },
  };
  const steps = def.steps.slice();
  const next = () => {
    if (stopped || !steps.length) {
      clearInterval(stopWatch);
      try { fs.rmSync(stopFile, { force: true }); } catch {}
      if (stopped) write('Stopped.');
      write('@@ND-EXIT ' + (stopped ? -1 : code));
      onDone?.(stopped ? -1 : code);
      return;
    }
    const st = steps.shift();
    let exe, args;
    if (st.ps) { exe = PS_EXE(); args = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(PS_PREFIX + st.ps, 'utf16le').toString('base64')]; }
    else { exe = st.exe(); args = typeof st.args === 'function' ? st.args() : st.args; }
    const dec = new TextDecoder(st.utf16 ? 'utf-16le' : 'utf-8');
    const lines = splitter((l) => write(l.replace(/\0/g, '')), (p) => progress(p.replace(/\0/g, '')));
    try {
      child = spawn(exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) { write('Could not start: ' + e.message); code = 1; return next(); }
    const onData = (b) => lines.push(dec.decode(b, { stream: true }));
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    const limit = setTimeout(() => { write('Taking too long, stopped.'); api.stop(); }, 90 * 60 * 1000);
    child.on('error', (e) => write('Could not start: ' + e.message));
    child.on('close', (c) => {
      clearTimeout(limit);
      lines.push(dec.decode());
      lines.end();
      if (c && !code && !st.anyCode) code = c;
      child = null;
      next();
    });
  };
  next();
  return api;
}

module.exports = { FIXES, TWEAKS, TWEAKS_READ_PS, runFix, LOG_RE, splitter, PS_PREFIX };
