// PC health for remote support (main process, the PC being helped): specs, live CPU / memory /
// processes, startup apps, end task, and starting the one-click fixes from fixes.js.
// Windows uses PowerShell + CIM (no admin needed to read). Other platforms get the basics,
// which keeps development and tests working.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const { FIXES, TWEAKS, TWEAKS_READ_PS, runFix } = require('./fixes');

const isWin = process.platform === 'win32';
const PS_EXE = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// One-shot PowerShell script -> stdout. Values go in through environment variables, never into the script.
function ps(script, { env = {}, timeout = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    const full = "$ErrorActionPreference = 'SilentlyContinue'; $ProgressPreference = 'SilentlyContinue'; [Console]::OutputEncoding = [Text.Encoding]::UTF8\n" + script;
    execFile(PS_EXE(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(full, 'utf16le').toString('base64')],
      { windowsHide: true, timeout, env: { ...process.env, ...env }, maxBuffer: 32 * 1024 * 1024 },
      (err, out) => (err && !String(out || '').trim() ? reject(err) : resolve(String(out || '').trim())));
  });
}
const json = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };
// PowerShell turns "no value" into {} in JSON: make those null again.
function clean(v) {
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === 'object') {
    const keys = Object.keys(v);
    if (!keys.length) return null;
    for (const k of keys) v[k] = clean(v[k]);
  }
  return v;
}
const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

// ---------------------------------------------------------------- specs (once per session)
const SPECS_PS = `
$o = [ordered]@{}
$os = Get-CimInstance Win32_OperatingSystem
$cv = Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion'
$o.os = [ordered]@{ name = [string]$os.Caption; version = [string]$cv.DisplayVersion; build = ([string]$os.BuildNumber + '.' + [string]$cv.UBR); arch = [string]$os.OSArchitecture; installed = $(if ($os.InstallDate) { $os.InstallDate.ToString('o') }); boot = $(if ($os.LastBootUpTime) { $os.LastBootUpTime.ToString('o') }) }
$cs = Get-CimInstance Win32_ComputerSystem
$bb = Get-CimInstance Win32_BaseBoard
$o.pc = [ordered]@{ maker = ([string]$cs.Manufacturer).Trim(); model = ([string]$cs.Model).Trim(); board = ([string]$bb.Manufacturer + ' ' + [string]$bb.Product).Trim(); user = [string]$cs.UserName; ram = [int64]$cs.TotalPhysicalMemory }
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$o.cpu = [ordered]@{ name = ([string]$cpu.Name).Trim(); cores = [int]$cpu.NumberOfCores; threads = [int]$cpu.NumberOfLogicalProcessors; mhz = [int]$cpu.MaxClockSpeed }
$o.ram = @(Get-CimInstance Win32_PhysicalMemory | ForEach-Object { [ordered]@{ size = [int64]$_.Capacity; speed = [int]$_.ConfiguredClockSpeed; type = [int]$_.SMBIOSMemoryType } })
$vram = @{}
Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}' -ErrorAction SilentlyContinue | ForEach-Object {
  $p = Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue
  if ($p.DriverDesc -and $p.'HardwareInformation.qwMemorySize') { $vram[[string]$p.DriverDesc] = [int64]$p.'HardwareInformation.qwMemorySize' }
}
$o.gpus = @(Get-CimInstance Win32_VideoController | ForEach-Object { [ordered]@{ name = [string]$_.Name; driver = [string]$_.DriverVersion; date = $(if ($_.DriverDate) { $_.DriverDate.ToString('yyyy-MM-dd') }); vram = $(if ($vram.ContainsKey([string]$_.Name)) { $vram[[string]$_.Name] } else { [int64]$_.AdapterRAM }) } })
$o.volumes = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { [ordered]@{ drive = [string]$_.DeviceID; label = [string]$_.VolumeName; size = [int64]$_.Size; free = [int64]$_.FreeSpace; fs = [string]$_.FileSystem } })
$o.disks = @(Get-PhysicalDisk | ForEach-Object { [ordered]@{ name = ([string]$_.FriendlyName).Trim(); media = [string]$_.MediaType; bus = [string]$_.BusType; health = [string]$_.HealthStatus; size = [int64]$_.Size } })
$b = Get-CimInstance Win32_Battery | Select-Object -First 1
if ($b) {
  $full = (Get-CimInstance -Namespace root/wmi -ClassName BatteryFullChargedCapacity | Select-Object -First 1).FullChargedCapacity
  $design = (Get-CimInstance -Namespace root/wmi -ClassName BatteryStaticData | Select-Object -First 1).DesignedCapacity
  $o.battery = [ordered]@{ percent = [int]$b.EstimatedChargeRemaining; plugged = ([int]$b.BatteryStatus -ne 1); health = $(if ($full -and $design) { [math]::Round(100 * $full / $design) }) }
}
$wifi = (netsh wlan show interfaces) -join "\`n"
$o.net = @(Get-NetAdapter -Physical | Where-Object Status -eq 'Up' | ForEach-Object {
  $ip = (Get-NetIPAddress -InterfaceIndex $_.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue | Select-Object -First 1).IPAddress
  $isWifi = ([string]$_.PhysicalMediaType -like '*802.11*') -or ([string]$_.InterfaceDescription -match 'Wi-?Fi|Wireless|WLAN')
  [ordered]@{ name = [string]$_.Name; desc = [string]$_.InterfaceDescription; speed = [string]$_.LinkSpeed; wifi = $isWifi; ip = [string]$ip; signal = $(if ($isWifi -and $wifi -match '(?m)^\\s*Signal\\s*:\\s*(\\d+)%') { [int]$Matches[1] }); ssid = $(if ($isWifi -and $wifi -match '(?m)^\\s*SSID\\s*:\\s*(.+)$') { $Matches[1].Trim() }) }
})
$o.av = @(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct | ForEach-Object { $s = [int]$_.productState; [ordered]@{ name = [string]$_.displayName; on = (($s -band 0x1000) -ne 0); current = (($s -band 0x10) -eq 0) } })
$o.rebootPending = (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending') -or (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired')
$hf = Get-HotFix | Where-Object { $_.InstalledOn } | Sort-Object InstalledOn -Descending | Select-Object -First 1
if ($hf) { $o.lastUpdate = $hf.InstalledOn.ToString('yyyy-MM-dd') }
$o | ConvertTo-Json -Depth 6 -Compress`;

async function linuxDisks() {
  return new Promise((resolve) => execFile('df', ['-kP', '-x', 'tmpfs', '-x', 'devtmpfs', '-x', 'overlay', '-x', 'squashfs'], { timeout: 4000 }, (err, out) => {
    if (err) return resolve([]);
    resolve(String(out).split('\n').slice(1).map((l) => l.trim().split(/\s+/)).filter((c) => c.length >= 6 && c[5].startsWith('/'))
      .map((c) => ({ drive: c[5], label: '', size: +c[1] * 1024, free: +c[3] * 1024, fs: '' }))
      // only disks a person would recognise: the system disk, /home and mounted drives
      .filter((d) => d.size >= 2e9 && (d.drive === '/' || /^\/(home|mnt|media|run\/media|data|srv)(\/|$)/.test(d.drive))).slice(0, 8));
  }));
}

// Hardware doesn't change during a session: kept for 10 minutes unless asked for fresh numbers
// (free space after a cleanup).
let specsCache = { t: 0, v: null };
async function specs(displays = [], fresh = false) {
  if (!fresh && specsCache.v && Date.now() - specsCache.t < 600000) return { ...specsCache.v, displays };
  let v;
  if (isWin) {
    v = clean(json(await ps(SPECS_PS, { timeout: 45000 }).catch(() => ''), {})) || {};
    for (const k of ['ram', 'gpus', 'volumes', 'disks', 'net', 'av']) v[k] = arr(v[k]);
  } else {
    const c = os.cpus();
    v = {
      os: { name: `${os.type()} ${os.release()}`, version: '', build: os.release(), arch: os.arch(), boot: new Date(Date.now() - os.uptime() * 1000).toISOString() },
      pc: { maker: '', model: os.hostname(), board: '', user: os.userInfo().username, ram: os.totalmem() },
      cpu: { name: c[0]?.model || 'CPU', cores: c.length, threads: c.length, mhz: c[0]?.speed || 0 },
      ram: [], gpus: [], volumes: await linuxDisks(), disks: [], av: [], rebootPending: false,
      net: Object.entries(os.networkInterfaces()).flatMap(([name, list]) => list.filter((a) => a.family === 'IPv4' && !a.internal).map((a) => ({ name, desc: name, speed: '', wifi: /^wl/.test(name), ip: a.address }))),
    };
  }
  v.host = os.hostname();
  specsCache = { t: Date.now(), v };
  return { ...v, displays };
}

// ---------------------------------------------------------------- live: CPU, memory, processes
let lastCpu = null;
function cpuPercent() {
  const now = os.cpus().map((c) => c.times);
  let pct = 0;
  if (lastCpu && lastCpu.length === now.length) {
    let idle = 0, total = 0;
    now.forEach((t, i) => {
      const p = lastCpu[i];
      const tt = (t.user + t.nice + t.sys + t.idle + t.irq) - (p.user + p.nice + p.sys + p.idle + p.irq);
      total += tt; idle += t.idle - p.idle;
    });
    pct = total > 0 ? Math.round((1 - idle / total) * 100) : 0;
  }
  lastCpu = now;
  return Math.max(0, Math.min(100, pct));
}

// A PowerShell kept running while someone watches the process list: much lighter than starting
// a new one every 2 seconds.
const MARK = '@@ND-DONE@@';
let shell = null;
function psShell() {
  if (shell && !shell.dead) return shell;
  const p = spawn(PS_EXE(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const sh = { p, buf: '', waiters: [], dead: false };
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (d) => {
    sh.buf += d;
    let i;
    while ((i = sh.buf.indexOf(MARK)) >= 0) {
      const out = sh.buf.slice(0, i);
      sh.buf = sh.buf.slice(i + MARK.length);
      const w = sh.waiters.shift();
      if (w) { clearTimeout(w.timer); w.resolve(out.trim()); }
    }
  });
  const die = () => { sh.dead = true; for (const w of sh.waiters.splice(0)) { clearTimeout(w.timer); w.reject(new Error('powershell ended')); } };
  p.on('exit', die);
  p.on('error', die);
  p.stdin.on('error', () => {});
  p.stdin.write("$ErrorActionPreference = 'SilentlyContinue'; [Console]::OutputEncoding = [Text.Encoding]::UTF8\n");
  sh.run = (line, timeout = 8000) => new Promise((resolve, reject) => {
    if (sh.dead) return reject(new Error('powershell ended'));
    const w = { resolve, reject, timer: setTimeout(() => { sh.dead = true; try { p.kill(); } catch {} reject(new Error('powershell timeout')); }, timeout) };
    sh.waiters.push(w);
    p.stdin.write(line + `; [Console]::Out.Write('${MARK}'); [Console]::Out.Flush()\n`);
  });
  shell = sh;
  return sh;
}
function stopShell() { if (shell && !shell.dead) { try { shell.p.stdin.end(); shell.p.kill(); } catch {} } shell = null; }

const PROTECTED = new Set(['system', 'idle', 'registry', 'memory compression', 'smss', 'csrss', 'wininit', 'winlogon', 'services', 'lsass', 'lsaiso', 'svchost', 'fontdrvhost', 'dwm', 'sihost', 'msmpeng', 'secure system', 'novadesk', 'electron', 'init', 'systemd', 'kthreadd', 'xvfb']);
let lastProcs = new Map(); // pid -> {cpu seconds, t}

async function processList() {
  const now = Date.now();
  let raw = [];
  if (isWin) {
    const out = await psShell().run("Get-Process | Select-Object Id, ProcessName, CPU, WorkingSet64, MainWindowTitle | ConvertTo-Json -Compress");
    raw = arr(json(out, [])).map((p) => ({ pid: p.Id, name: String(p.ProcessName || ''), cpu: Number(p.CPU) || 0, mem: Number(p.WorkingSet64) || 0, title: String(p.MainWindowTitle || '') }));
  } else {
    const out = await new Promise((r) => execFile('ps', ['-eo', 'pid=,comm=,time=,rss='], { timeout: 4000, maxBuffer: 8 << 20 }, (e, o) => r(e ? '' : String(o))));
    raw = out.split('\n').map((l) => l.trim().split(/\s+/)).filter((c) => c.length >= 4).map((c) => {
      const t = c[2].split(/[-:]/).map(Number);
      const secs = t.length === 4 ? t[0] * 86400 + t[1] * 3600 + t[2] * 60 + t[3] : t.length === 3 ? t[0] * 3600 + t[1] * 60 + t[2] : 0;
      return { pid: +c[0], name: c[1], cpu: secs, mem: +c[3] * 1024, title: '' };
    });
  }
  const threads = os.cpus().length || 1;
  const groups = new Map();
  const seen = new Map();
  for (const p of raw) {
    const prev = lastProcs.get(p.pid);
    const pct = prev && now > prev.t ? Math.max(0, ((p.cpu - prev.cpu) / ((now - prev.t) / 1000)) / threads * 100) : 0;
    seen.set(p.pid, { cpu: p.cpu, t: now });
    const key = p.name.toLowerCase();
    const g = groups.get(key) || { name: p.name, count: 0, cpu: 0, mem: 0, title: '', pids: [] };
    g.count++; g.cpu += pct; g.mem += p.mem; g.pids.push(p.pid);
    if (!g.title && p.title) g.title = p.title.slice(0, 80);
    groups.set(key, g);
  }
  lastProcs = seen;
  return [...groups.values()]
    .map((g) => ({ ...g, cpu: Math.round(g.cpu * 10) / 10, protected: PROTECTED.has(g.name.toLowerCase()) || g.pids.includes(process.pid), pids: g.pids.slice(0, 64) }))
    .sort((a, b) => b.cpu - a.cpu || b.mem - a.mem)
    .slice(0, 60);
}

async function live() {
  const total = os.totalmem(), free = os.freemem();
  let procs = [];
  try { procs = await processList(); } catch (e) { stopShell(); }
  return { cpu: cpuPercent(), ram: { used: total - free, total }, procs, uptime: Math.round(os.uptime()), t: Date.now() };
}

// End every process with this name (Task Manager style), unless it's part of Windows or NovaDesk.
async function endTask(name, helperOp) {
  const list = await processList().catch(() => []);
  const g = list.find((x) => x.name.toLowerCase() === String(name).toLowerCase());
  if (!g) return { ok: false, error: 'gone' };
  if (g.protected) return { ok: false, error: 'protected' };
  let killed = 0, failed = 0;
  for (const pid of g.pids) {
    try { process.kill(pid); killed++; }
    catch { if (helperOp?.({ o: 'kill', pid })) killed++; else failed++; }
  }
  return { ok: killed > 0, killed, failed };
}

// ---------------------------------------------------------------- startup apps
const STARTUP_PS = `
$out = New-Object System.Collections.ArrayList
$skip = @('PSPath', 'PSParentPath', 'PSChildName', 'PSDrive', 'PSProvider')
$sa = 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved'
function On($key, $name) { $v = (Get-ItemProperty -LiteralPath $key -Name $name -ErrorAction SilentlyContinue).$name; if ($v -is [byte[]] -and $v.Length -gt 0) { return (($v[0] -band 1) -eq 0) }; return $true }
foreach ($r in @(@{ s = 'user'; k = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'; a = "HKCU:\\$sa\\Run" }, @{ s = 'machine'; k = 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'; a = "HKLM:\\$sa\\Run" }, @{ s = 'machine32'; k = 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run'; a = "HKLM:\\$sa\\Run32" })) {
  $p = Get-ItemProperty -LiteralPath $r.k -ErrorAction SilentlyContinue
  if (-not $p) { continue }
  foreach ($x in $p.PSObject.Properties) { if ($skip -contains $x.Name) { continue }; [void]$out.Add([ordered]@{ name = $x.Name; cmd = [string]$x.Value; scope = $r.s; on = (On $r.a $x.Name) }) }
}
foreach ($f in @(@{ s = 'userFolder'; d = [Environment]::GetFolderPath('Startup'); a = "HKCU:\\$sa\\StartupFolder" }, @{ s = 'machineFolder'; d = [Environment]::GetFolderPath('CommonStartup'); a = "HKLM:\\$sa\\StartupFolder" })) {
  Get-ChildItem -LiteralPath $f.d -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne 'desktop.ini' } | ForEach-Object { [void]$out.Add([ordered]@{ name = $_.Name; cmd = $_.FullName; scope = $f.s; on = (On $f.a $_.Name) }) }
}
ConvertTo-Json -InputObject @($out) -Compress -Depth 3`;

// Same switch as Task Manager's Startup tab (StartupApproved), so it shows the same there.
const STARTUP_SET_PS = `
$sa = 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved'
$map = @{ user = "HKCU:\\$sa\\Run"; machine = "HKLM:\\$sa\\Run"; machine32 = "HKLM:\\$sa\\Run32"; userFolder = "HKCU:\\$sa\\StartupFolder"; machineFolder = "HKLM:\\$sa\\StartupFolder" }
$key = $map[$env:ND_SCOPE]
if (-not $key -or -not $env:ND_NAME) { Write-Output 'bad'; exit 2 }
if (-not (Test-Path -LiteralPath $key)) { New-Item -Path $key -Force | Out-Null }
if ($env:ND_ON -eq '1') { $v = [byte[]](2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0) } else { $v = [byte[]](@(3, 0, 0, 0) + [BitConverter]::GetBytes([DateTime]::Now.ToFileTime())) }
try { New-ItemProperty -LiteralPath $key -Name $env:ND_NAME -PropertyType Binary -Value $v -Force -ErrorAction Stop | Out-Null; Write-Output 'ok' } catch { Write-Output 'denied'; exit 1 }`;

const STARTUP_SCOPES = ['user', 'machine', 'machine32', 'userFolder', 'machineFolder'];
async function startupList() {
  if (!isWin) return [];
  return arr(json(await ps(STARTUP_PS).catch(() => '[]'), [])).map((x) => ({ name: String(x.name), cmd: String(x.cmd || ''), scope: String(x.scope), on: x.on !== false }));
}
// For the elevated helper too (machine-wide entries need admin).
async function startupSetDirect(scope, name, on) {
  if (!isWin || !STARTUP_SCOPES.includes(scope) || !name || String(name).length > 260) return false;
  const out = await ps(STARTUP_SET_PS, { env: { ND_SCOPE: scope, ND_NAME: String(name), ND_ON: on ? '1' : '0' } }).catch(() => '');
  return out.trim() === 'ok';
}
async function startupSet(scope, name, on, helperOp) {
  if (!STARTUP_SCOPES.includes(scope)) return { ok: false, error: 'bad' };
  if (scope.startsWith('machine')) {
    if (helperOp?.({ o: 'startup', scope, name: String(name), on: !!on })) {
      // the helper doesn't answer: read the list back to confirm
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 500));
        const e = (await startupList()).find((x) => x.scope === scope && x.name === name);
        if (e && e.on === !!on) return { ok: true };
      }
      return { ok: false, error: 'admin' };
    }
    return { ok: false, error: 'admin' };
  }
  return (await startupSetDirect(scope, name, on)) ? { ok: true } : { ok: false, error: 'denied' };
}

// ---------------------------------------------------------------- diagnostics (read only, no admin)
// String.raw: backslashes stay as PowerShell needs them. No backticks or dollar-braces in these.
const NET_PS = String.raw`
$wifi = (netsh wlan show interfaces) -join [char]10
$list = New-Object System.Collections.ArrayList
foreach ($a in @(Get-NetAdapter -ErrorAction SilentlyContinue | Sort-Object @{ e = { $_.Status -ne 'Up' } }, Name)) {
  if (-not $a.HardwareInterface -and $a.Status -ne 'Up') { continue }
  $ips = @(Get-NetIPAddress -InterfaceIndex $a.ifIndex -ErrorAction SilentlyContinue)
  $v4 = @($ips | Where-Object { $_.AddressFamily -eq 'IPv4' } | ForEach-Object { $_.IPAddress + '/' + $_.PrefixLength })
  $v6 = @($ips | Where-Object { $_.AddressFamily -eq 'IPv6' -and $_.IPAddress -notlike 'fe80*' } | Select-Object -First 2 | ForEach-Object { $_.IPAddress })
  $gw = (Get-NetRoute -InterfaceIndex $a.ifIndex -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object RouteMetric | Select-Object -First 1).NextHop
  $dns = @((Get-DnsClientServerAddress -InterfaceIndex $a.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue).ServerAddresses)
  $dhcp = [string](Get-NetIPInterface -InterfaceIndex $a.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue).Dhcp
  $isWifi = ([string]$a.PhysicalMediaType -like '*802.11*') -or ([string]$a.InterfaceDescription -match 'Wi-?Fi|Wireless|WLAN')
  $w = $null
  if ($isWifi -and $a.Status -eq 'Up') {
    $w = [ordered]@{}
    foreach ($f in @(@('ssid', '^\s*SSID\s*:\s*(.+)$'), @('signal', '^\s*Signal\s*:\s*(\d+)\s*%'), @('radio', '^\s*Radio type\s*:\s*(.+)$'), @('band', '^\s*Band\s*:\s*(.+)$'), @('channel', '^\s*Channel\s*:\s*(\d+)'), @('rx', '^\s*Receive rate \(Mbps\)\s*:\s*([\d.,]+)'), @('auth', '^\s*Authentication\s*:\s*(.+)$'))) {
      if ($wifi -match ('(?m)' + $f[1])) { $w[$f[0]] = $Matches[1].Trim() }
    }
  }
  [void]$list.Add([ordered]@{ name = [string]$a.Name; desc = [string]$a.InterfaceDescription; up = ($a.Status -eq 'Up'); speed = [string]$a.LinkSpeed; mac = [string]$a.MacAddress; virtual = (-not $a.HardwareInterface); wifi = $isWifi; ipv4 = $v4; ipv6 = $v6; gateway = [string]$gw; dns = $dns; dhcp = ($dhcp -eq 'Enabled'); w = $w })
}
ConvertTo-Json -InputObject @($list) -Compress -Depth 4`;

const NETTEST_PS = String.raw`
$r = [ordered]@{}
$gw = (Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue | Sort-Object RouteMetric | Select-Object -First 1).NextHop
function Test-NdPing($h) {
  if (-not $h) { return $null }
  $p = New-Object System.Net.NetworkInformation.Ping
  $t = @()
  for ($i = 0; $i -lt 4; $i++) { try { $x = $p.Send($h, 1200); if ($x.Status -eq 'Success') { $t += [int]$x.RoundtripTime } } catch {} }
  [ordered]@{ to = [string]$h; ok = ($t.Count -gt 0); ms = $(if ($t.Count) { [int](($t | Measure-Object -Average).Average) }); lost = 4 - $t.Count }
}
$r.gateway = Test-NdPing $gw
$r.internet = Test-NdPing '1.1.1.1'
$sw = [Diagnostics.Stopwatch]::StartNew()
try { $null = [Net.Dns]::GetHostAddresses('www.msftconnecttest.com'); $r.dns = [ordered]@{ ok = $true; ms = [int]$sw.ElapsedMilliseconds } } catch { $r.dns = [ordered]@{ ok = $false } }
$sw = [Diagnostics.Stopwatch]::StartNew()
try { $w = Invoke-WebRequest -UseBasicParsing -TimeoutSec 6 -Uri 'http://www.msftconnecttest.com/connecttest.txt' -ErrorAction Stop; $r.web = [ordered]@{ ok = ([string]$w.Content -like 'Microsoft Connect Test*'); ms = [int]$sw.ElapsedMilliseconds } } catch { $r.web = [ordered]@{ ok = $false } }
$r | ConvertTo-Json -Compress -Depth 3`;

const UNINSTALL_KEYS = String.raw`'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'`;
// other remote access apps: worth knowing about on a PC someone may have been scammed on
const REMOTE_RE = 'AnyDesk|TeamViewer|UltraViewer|RustDesk|ScreenConnect|ConnectWise Control|LogMeIn|Splashtop|Supremo|AeroAdmin|Ammyy|Chrome Remote Desktop|Zoho Assist|GoToAssist|GoTo Resolve|RemotePC|DWService|HopToDesk|Remote Utilities|NetSupport';

const SECURITY_PS = String.raw`
$o = [ordered]@{}
$o.firewall = @(Get-NetFirewallProfile -ErrorAction SilentlyContinue | ForEach-Object { [ordered]@{ name = [string]$_.Name; on = ([string]$_.Enabled -eq 'True') } })
$sb = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\SecureBoot\State' -ErrorAction SilentlyContinue).UEFISecureBootEnabled
$o.secureBoot = $(if ($null -ne $sb) { [int]$sb -eq 1 } else { $null })
$fwt = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control' -ErrorAction SilentlyContinue).PEFirmwareType
$o.uefi = $(if ($null -ne $fwt) { [int]$fwt -eq 2 } else { $null })
$tpm = @(Get-PnpDevice -Class SecurityDevices -PresentOnly -ErrorAction SilentlyContinue | Where-Object { [string]$_.FriendlyName -like 'Trusted Platform Module*' }) | Select-Object -First 1
$o.tpm = $(if ($tpm) { [ordered]@{ name = [string]$tpm.FriendlyName; ok = ([string]$tpm.Status -eq 'OK') } } else { $null })
try { $bl = (New-Object -ComObject Shell.Application).NameSpace($env:SystemDrive + '\').Self.ExtendedProperty('System.Volume.BitLockerProtection'); $o.bitlocker = $(if ($null -ne $bl) { [int]$bl } else { $null }) } catch { $o.bitlocker = $null }
$pol = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' -ErrorAction SilentlyContinue
$o.uac = $(if ($pol) { [ordered]@{ on = ([int]$pol.EnableLUA -eq 1); level = [int]$pol.ConsentPromptBehaviorAdmin; dim = ([int]$pol.PromptOnSecureDesktop -eq 1) } } else { $null })
$lic = Get-CimInstance SoftwareLicensingProduct -Filter "ApplicationID = '55c92734-d682-4d71-983e-d6ec3f16059f' AND PartialProductKey IS NOT NULL" -ErrorAction SilentlyContinue | Select-Object -First 1
$o.activated = $(if ($lic) { [int]$lic.LicenseStatus -eq 1 } else { $null })
try { $mp = Get-MpComputerStatus -ErrorAction Stop; $o.defender = [ordered]@{ mode = [string]$mp.AMRunningMode; realtime = [bool]$mp.RealTimeProtectionEnabled; tamper = [bool]$mp.IsTamperProtected; age = [int]$mp.AntivirusSignatureAge } } catch { $o.defender = $null }
$ts = Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server' -ErrorAction SilentlyContinue
$o.rdp = $(if ($ts) { [int]$ts.fDenyTSConnections -eq 0 } else { $null })
$o.remote = @(Get-ItemProperty -Path @(UNINSTALL_KEYS) -ErrorAction SilentlyContinue | Where-Object { [string]$_.DisplayName -match $env:ND_RE } | ForEach-Object { [string]$_.DisplayName } | Sort-Object -Unique)
$o.remoteRunning = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -match $env:ND_RE } | ForEach-Object { [string]$_.ProcessName } | Sort-Object -Unique)
$o | ConvertTo-Json -Compress -Depth 4`.replace('UNINSTALL_KEYS', UNINSTALL_KEYS);

const PROBLEMS_PS = String.raw`
$o = [ordered]@{}
$since = (Get-Date).AddDays(-7)
function Get-NdCount($events) { @($events | ForEach-Object { [string]$_.Properties[0].Value } | Where-Object { $_ } | Group-Object | Sort-Object Count -Descending | Select-Object -First 8 | ForEach-Object { [ordered]@{ app = [string]$_.Name; count = [int]$_.Count } }) }
$o.crashes = Get-NdCount (Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = 'Application Error'; Id = 1000; StartTime = $since } -MaxEvents 300 -ErrorAction SilentlyContinue)
$o.hangs = Get-NdCount (Get-WinEvent -FilterHashtable @{ LogName = 'Application'; ProviderName = 'Application Hang'; Id = 1002; StartTime = $since } -MaxEvents 300 -ErrorAction SilentlyContinue)
$o.bsod = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; Id = 1001; StartTime = (Get-Date).AddDays(-30) } -MaxEvents 100 -ErrorAction SilentlyContinue | Where-Object { $_.ProviderName -match 'WER-SystemErrorReporting|BugCheck' } | ForEach-Object { $_.TimeCreated.ToString('o') })
$o.shutdowns = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Kernel-Power'; Id = 41; StartTime = $since } -MaxEvents 100 -ErrorAction SilentlyContinue).Count
$ev = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; Level = 1, 2; StartTime = $since } -MaxEvents 300 -ErrorAction SilentlyContinue | Where-Object { $_.ProviderName -notmatch 'DistributedCOM' })
$o.errors = @($ev | Group-Object ProviderName, Id | Sort-Object Count -Descending | Select-Object -First 10 | ForEach-Object {
  $e = $_.Group[0]
  $m = ([string]$e.Message -split '\r?\n')[0]
  [ordered]@{ source = [string]$e.ProviderName; id = [int]$e.Id; count = [int]$_.Count; last = $e.TimeCreated.ToString('o'); msg = $m.Substring(0, [Math]::Min(240, $m.Length)) }
})
$o.devices = @(Get-CimInstance Win32_PnPEntity -Filter 'ConfigManagerErrorCode <> 0' -ErrorAction SilentlyContinue | Select-Object -First 20 | ForEach-Object { [ordered]@{ name = [string]$_.Name; code = [int]$_.ConfigManagerErrorCode; cls = [string]$_.PNPClass } })
$o | ConvertTo-Json -Compress -Depth 4`;

const APPS_PS = String.raw`
$seen = @{}
$out = New-Object System.Collections.ArrayList
foreach ($k in @(UNINSTALL_KEYS)) {
  $tag = $(if ($k -like 'HKCU*') { 'u' } elseif ($k -like '*WOW6432Node*') { 'w' } else { 'm' })
  foreach ($p in @(Get-ItemProperty -Path $k -ErrorAction SilentlyContinue)) {
    if (-not $p.DisplayName -or -not $p.UninstallString -or [int]$p.SystemComponent -eq 1 -or $p.ParentKeyName -or [string]$p.ReleaseType -match 'Update|Hotfix') { continue }
    $key = ([string]$p.DisplayName).ToLower() + '|' + [string]$p.DisplayVersion
    if ($seen[$key]) { continue }
    $seen[$key] = 1
    [void]$out.Add([ordered]@{ id = $tag + ':' + $p.PSChildName; name = [string]$p.DisplayName; ver = [string]$p.DisplayVersion; pub = [string]$p.Publisher; size = [int64]$p.EstimatedSize * 1024; date = [string]$p.InstallDate })
  }
}
ConvertTo-Json -InputObject @($out) -Compress`.replace('UNINSTALL_KEYS', UNINSTALL_KEYS);

// Finds the program's own uninstaller (from the registry of this PC). It runs as the person at the
// PC: Windows asks them for admin if the uninstaller needs it, and its window shows on their screen.
const UNINSTALL_FIND_PS = String.raw`
$root = switch ($env:ND_ID.Substring(0, 1)) { 'u' { 'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall' } 'w' { 'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall' } default { 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall' } }
$p = Get-ItemProperty -LiteralPath (Join-Path $root $env:ND_ID.Substring(2)) -ErrorAction SilentlyContinue
if (-not $p -or -not $p.UninstallString) { '{"error":"gone"}'; exit 0 }
$u = ([string]$p.UninstallString).Trim()
if ($u -match '(?i)^"?msiexec(\.exe)?"?\s+/[IX]\s*(\{[0-9A-F-]+\})') { $exe = 'msiexec.exe'; $rest = '/X' + $Matches[2] }
elseif ($u -match '^"([^"]+)"\s*(.*)$') { $exe = $Matches[1]; $rest = $Matches[2] }
elseif ($u -match '(?i)^(.+?\.exe)\s*(.*)$') { $exe = $Matches[1]; $rest = $Matches[2] }
else { $exe = $u; $rest = '' }
[ordered]@{ name = [string]$p.DisplayName; exe = $exe; args = $rest } | ConvertTo-Json -Compress`;

async function netInfo() {
  if (!isWin) {
    return Object.entries(os.networkInterfaces()).map(([name, list]) => ({ name, desc: name, up: true, speed: '', mac: list[0]?.mac || '', virtual: /^(lo|docker|veth|br-)/.test(name), wifi: /^wl/.test(name),
      ipv4: list.filter((a) => a.family === 'IPv4').map((a) => a.cidr), ipv6: list.filter((a) => a.family === 'IPv6' && !/^fe80/i.test(a.address)).slice(0, 2).map((a) => a.address), gateway: '', dns: [], dhcp: false, w: null }));
  }
  return arr(clean(json(await ps(NET_PS, { timeout: 30000 }).catch(() => '[]'), [])));
}
async function netTest() {
  if (!isWin) return { gateway: null, internet: null, dns: null, web: null };
  return clean(json(await ps(NETTEST_PS, { timeout: 40000 }).catch(() => ''), {})) || {};
}
async function security() {
  if (!isWin) return {};
  const v = clean(json(await ps(SECURITY_PS, { timeout: 40000, env: { ND_RE: REMOTE_RE } }).catch(() => ''), {})) || {};
  for (const k of ['firewall', 'remote', 'remoteRunning']) v[k] = arr(v[k]);
  return v;
}
async function problems() {
  if (!isWin) return { crashes: [], hangs: [], bsod: [], shutdowns: 0, errors: [], devices: [] };
  const v = clean(json(await ps(PROBLEMS_PS, { timeout: 60000 }).catch(() => ''), {})) || {};
  for (const k of ['crashes', 'hangs', 'bsod', 'errors', 'devices']) v[k] = arr(v[k]);
  return v;
}
async function apps() {
  if (!isWin) return [];
  return arr(json(await ps(APPS_PS, { timeout: 40000 }).catch(() => '[]'), [])).map((a) => ({ id: String(a.id), name: String(a.name || ''), ver: String(a.ver || ''), pub: String(a.pub || ''), size: Number(a.size) || 0, date: String(a.date || '') }));
}
async function uninstall(id) {
  if (!isWin) return { ok: false, error: 'windows-only' };
  if (!/^[umw]:[^\\/\0]{1,200}$/.test(String(id))) return { ok: false, error: 'bad' };
  const f = json(await ps(UNINSTALL_FIND_PS, { env: { ND_ID: String(id) } }).catch(() => ''), null);
  if (!f || f.error || !f.exe) return { ok: false, error: f?.error || 'gone' };
  // Start-Process waits while Windows asks for admin: started on its own, so nothing here waits on it
  const cmd = f.args ? 'Start-Process -FilePath $env:ND_EXE -ArgumentList $env:ND_ARGS' : 'Start-Process -FilePath $env:ND_EXE';
  const child = spawn(PS_EXE(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', cmd],
    { windowsHide: true, detached: true, stdio: 'ignore', env: { ...process.env, ND_EXE: String(f.exe), ND_ARGS: String(f.args || '') } });
  child.on('error', () => {});
  child.unref();
  return { ok: true, name: String(f.name || '') };
}

// ---------------------------------------------------------------- tweaks (read; changes run as fixes)
// states: true / false, or null when unknown; na: tweaks this Windows doesn't have
async function tweaks() {
  if (!isWin) return { build: 0, states: {}, na: [] };
  const v = json(await ps(TWEAKS_READ_PS, { timeout: 30000 }).catch(() => ''), null);
  if (!v || typeof v !== 'object') return { build: 0, states: {}, na: [], error: 'read' };
  const build = Number(v.build) || 0;
  const states = {}, na = [];
  for (const [id, t] of Object.entries(TWEAKS)) {
    const s = v.states?.[id];
    states[id] = typeof s === 'boolean' ? s : null;
    if ((t.win11 && build < 22000) || (t.minBuild && build < t.minBuild) || (t.noBuilds && build >= t.noBuilds[0] && build < t.noBuilds[1])) na.push(id);
  }
  return { build, states, na };
}

// ---------------------------------------------------------------- fixes
const runs = new Map(); // run id -> {stop, tail}
function fixDir() {
  const d = path.join(os.tmpdir(), 'NovaDesk', 'fixes');
  fs.mkdirSync(d, { recursive: true });
  return d;
}
function cleanOldLogs() {
  try {
    const d = fixDir();
    for (const f of fs.readdirSync(d)) {
      const p = path.join(d, f);
      if (Date.now() - fs.statSync(p).mtimeMs > 24 * 3600e3) fs.rmSync(p, { force: true });
    }
  } catch {}
}

// Follows a fix's log and reports new lines / progress / the end.
function tail(log, emit, { startWithin = 0 } = {}) {
  let pos = 0, pend = '', started = false, done = false;
  const t0 = Date.now();
  const timer = setInterval(() => {
    let size = 0;
    try { size = fs.statSync(log).size; } catch {}
    const lines = [];
    let progress = null, code = null;
    if (size > pos) {
      const fd = fs.openSync(log, 'r');
      const b = Buffer.alloc(Math.min(size - pos, 4 << 20));
      fs.readSync(fd, b, 0, b.length, pos);
      fs.closeSync(fd);
      pos += b.length;
      pend += b.toString('utf8');
      const parts = pend.split('\n');
      pend = parts.pop();
      for (const l of parts) {
        if (l === '@@ND-START') started = true;
        else if (l.startsWith('@@ND-EXIT ')) { done = true; code = Number(l.slice(10)) || 0; }
        else if (l.startsWith('@@ND-P ')) progress = l.slice(7);
        else if (l.trim()) lines.push(l.slice(0, 500));
      }
    }
    if (!started && !done && startWithin && Date.now() - t0 > startWithin) {
      done = true; code = 1223;
      lines.push('No one answered the Windows admin prompt on that PC.');
    }
    // the fix's process died without saying it's done: don't watch its log forever
    if (!done && Date.now() - t0 > 3 * 3600e3) { done = true; code = 1; lines.push('The fix stopped answering.'); }
    if (lines.length || progress != null || done) emit({ lines: lines.slice(-200), progress, done, code });
    if (done) clearInterval(timer);
  }, 300);
  return () => clearInterval(timer);
}

// mode: 'direct' (as this user), 'helper' (as admin, no prompt), 'uac' (as admin after the
// person at the PC clicks Yes on a Windows prompt)
function startFix(id, emit, { helperOp, exePath, exeArgs = [] } = {}) {
  const def = FIXES[id];
  if (!def) return { ok: false, error: 'unknown' };
  if (!isWin) return { ok: false, error: 'windows-only' };
  cleanOldLogs();
  const run = crypto.randomBytes(8).toString('hex');
  const log = path.join(fixDir(), run + '.log');
  fs.writeFileSync(log, '');
  let mode = 'direct';
  if (def.admin && helperOp?.({ o: 'fix', id, log })) mode = 'helper';
  else if (def.admin === true) {
    mode = 'uac';
    const args = [...exeArgs, '--run-fix', id, log].map((a) => `"${String(a).replace(/"/g, '')}"`).join(' ');
    execFile(PS_EXE(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:ND_EXE -ArgumentList $env:ND_ARGS -Verb RunAs -WindowStyle Hidden'],
      { windowsHide: true, env: { ...process.env, ND_EXE: exePath, ND_ARGS: args } }, (err) => {
        if (err) { try { fs.appendFileSync(log, 'The admin prompt on that PC was answered No.\n@@ND-EXIT 1223\n'); } catch {} }
      });
  } else {
    runFix(id, log);
  }
  const r = { log, mode };
  r.untail = tail(log, (ev) => { emit({ run, ...ev }); if (ev.done) runs.delete(run); }, { startWithin: mode === 'uac' ? 120000 : 0 });
  runs.set(run, r);
  return { ok: true, run, mode };
}
function stopFix(run) {
  const r = runs.get(run);
  if (!r) return false;
  try { fs.writeFileSync(r.log + '.stop', ''); } catch {}
  return true;
}
function stopAll() {
  for (const run of runs.keys()) stopFix(run);
  stopShell();
}

module.exports = { specs, live, endTask, startupList, startupSet, startupSetDirect, tweaks, netInfo, netTest, security, problems, apps, uninstall, startFix, stopFix, stopAll, stopShell, ps };
