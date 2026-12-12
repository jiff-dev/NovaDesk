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

module.exports = { FIXES, runFix, LOG_RE, splitter, PS_PREFIX };
