// File transfer + file clipboard helpers for the main process.
//
// Sending:   expand(paths) -> list of files/folders, then openRead/read/closeRead per file.
// Receiving: beginBatch(purpose, topNames) -> openWrite/write/closeWrite per file -> endBatch.
//   purpose 'drop'     -> saved on the Desktop (drag & drop)
//   purpose 'paste'    -> temp folder, then put on the clipboard so Ctrl+V pastes them
//   purpose 'clip'     -> temp folder, then put on the clipboard (copied on the other PC)
//   purpose 'upload'   -> a folder picked in the remote file browser
//   purpose 'download' -> Downloads (files pulled from the other PC's file browser)
// Browsing (the PC being helped): listDir / drives / makeFolder / renameItem.

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');

const MAX_ITEMS = 20000;
const reads = new Map();
const writes = new Map();
const batches = new Map();
const newId = () => crypto.randomBytes(8).toString('hex');

// ---------------------------------------------------------------- sending
async function expand(paths) {
  const out = [];
  async function walk(p, rel) {
    if (out.length >= MAX_ITEMS) return;
    const st = await fsp.stat(p);
    if (st.isDirectory()) {
      out.push({ dir: true, rel });
      for (const name of await fsp.readdir(p)) await walk(path.join(p, name), rel + '/' + name);
    } else if (st.isFile()) {
      out.push({ path: p, rel, size: st.size });
    }
  }
  for (const p of paths) {
    try { await walk(p, path.basename(p)); } catch (e) { console.warn('skip', p, e.message); }
  }
  return out;
}
async function openRead(p) {
  const fh = await fsp.open(p, 'r');
  const id = newId();
  reads.set(id, fh);
  return id;
}
async function read(id, n) {
  const fh = reads.get(id);
  if (!fh) return null;
  const buf = Buffer.allocUnsafe(n);
  const { bytesRead } = await fh.read(buf, 0, n, null);
  return bytesRead ? buf.subarray(0, bytesRead) : null;
}
async function closeRead(id) {
  const fh = reads.get(id);
  reads.delete(id);
  if (fh) await fh.close().catch(() => {});
}

// ---------------------------------------------------------------- receiving
function cleanName(s) {
  return String(s).replace(/[<>:"|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').slice(0, 200) || 'file';
}
function safeRel(rel) {
  const parts = String(rel).split(/[\\/]+/).filter((p) => p && p !== '.' && p !== '..').map(cleanName);
  return parts.length ? parts : ['file'];
}
function uniqueName(dir, name) {
  if (!fs.existsSync(path.join(dir, name))) return name;
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  for (let i = 1; i < 10000; i++) {
    const n = `${base} (${i})${ext}`;
    if (!fs.existsSync(path.join(dir, n))) return n;
  }
  return `${base}-${Date.now()}${ext}`;
}
function beginBatch(purpose, desktopDir, dest) {
  const id = newId();
  const dir = purpose === 'drop' ? desktopDir : purpose === 'upload' || purpose === 'download' ? dest : path.join(os.tmpdir(), 'NovaDesk', id);
  if (!dir) throw new Error('no folder');
  fs.mkdirSync(dir, { recursive: true });
  batches.set(id, { id, purpose, dir, tops: new Map(), streams: new Set() });
  return id;
}
function resolveTarget(b, rel) {
  const parts = safeRel(rel);
  let top = b.tops.get(parts[0]);
  if (!top) { top = uniqueName(b.dir, parts[0]); b.tops.set(parts[0], top); }
  return path.join(b.dir, top, ...parts.slice(1));
}
async function makeDir(batchId, rel) {
  const b = batches.get(batchId);
  if (b) await fsp.mkdir(resolveTarget(b, rel), { recursive: true });
}
async function openWrite(batchId, rel) {
  const b = batches.get(batchId);
  if (!b) throw new Error('no batch');
  const target = resolveTarget(b, rel);
  await fsp.mkdir(path.dirname(target), { recursive: true });
  const fh = await fsp.open(target, 'w');
  const id = newId();
  writes.set(id, { fh, batch: b, target });
  return id;
}
async function write(id, buf) {
  const w = writes.get(id);
  if (!w) return;
  // a view on the received bytes, not a copy (they can be 1 MB per call)
  const b = Buffer.isBuffer(buf) ? buf : ArrayBuffer.isView(buf) ? Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength) : Buffer.from(buf);
  await w.fh.write(b);
}
async function closeWrite(id) {
  const w = writes.get(id);
  writes.delete(id);
  if (w) await w.fh.close().catch(() => {});
}
// Everything this PC received during sessions, newest last, so it can be wiped later.
// {path, t, temp}  temp = our own temp folder (safe to delete), else a real location (Desktop).
const receivedLog = [];
function endBatch(batchId) {
  const b = batches.get(batchId);
  batches.delete(batchId);
  if (!b) return { dir: null, items: [] };
  const items = [...b.tops.values()].map((n) => path.join(b.dir, n));
  const temp = b.purpose === 'paste' || b.purpose === 'clip'; // our temp folder; the rest are real places
  const now = Date.now();
  for (const it of items) receivedLog.push({ path: it, t: now, temp });
  while (receivedLog.length > 5000) receivedLog.shift();
  return { dir: b.dir, items };
}

// Delete everything received in the last `seconds`. Returns how many items were removed.
async function wipeReceived(seconds) {
  const cutoff = Date.now() - Math.max(0, seconds) * 1000;
  let deleted = 0, failed = 0;
  for (let i = receivedLog.length - 1; i >= 0; i--) {
    const r = receivedLog[i];
    if (r.t < cutoff) break; // older entries are even older; stop
    try { await fsp.rm(r.path, { recursive: true, force: true }); deleted++; receivedLog.splice(i, 1); }
    catch { failed++; }
  }
  return { deleted, failed };
}
function clearReceivedLog() { receivedLog.length = 0; }
async function abortBatch(batchId) {
  const b = batches.get(batchId);
  batches.delete(batchId);
  for (const [id, w] of writes) {
    if (w.batch === b) { writes.delete(id); await w.fh.close().catch(() => {}); await fsp.rm(w.target, { force: true }).catch(() => {}); }
  }
}

// ---------------------------------------------------------------- browsing (remote file browser)
const BAD_NAME = /[<>:"/\\|?*\x00-\x1f]/;
const validName = (n) => typeof n === 'string' && n.length > 0 && n.length <= 255 && !BAD_NAME.test(n) && n !== '.' && n !== '..' && !/[. ]$/.test(n);
function absDir(p) {
  if (typeof p !== 'string' || !p || !path.isAbsolute(p)) return null;
  return path.resolve(p);
}
// An existing folder, or null.
function checkDir(p) {
  const d = absDir(p);
  try { return d && fs.statSync(d).isDirectory() ? d : null; } catch { return null; }
}
async function drives() {
  if (process.platform !== 'win32') {
    const s = await fsp.statfs('/').catch(() => null);
    return [{ p: '/', size: s ? s.blocks * s.bsize : 0, free: s ? s.bavail * s.bsize : 0 }];
  }
  // A drive that doesn't answer quickly (empty DVD drive, lost network drive) is left out.
  const one = (l) => Promise.race([
    fsp.statfs(l + ':\\').then((s) => ({ p: l + ':\\', size: s.blocks * s.bsize, free: s.bavail * s.bsize })),
    new Promise((r) => setTimeout(() => r(null), 1500)),
  ]).catch(() => null);
  return (await Promise.all([...'CDEFGHIJKLMNOPQRSTUVWXYZAB'].map(one))).filter((d) => d && d.size > 0);
}
// Folder contents, folders first. {n: name, d: 1 for folders, s: size, m: modified}
async function listDir(dir, max = 20000) {
  const d = absDir(dir);
  if (!d) throw new Error('bad path');
  const ents = await fsp.readdir(d, { withFileTypes: true });
  const out = [];
  let i = 0;
  const work = async () => {
    while (i < ents.length && i < max) {
      const e = ents[i++];
      let st = null;
      try { st = await fsp.stat(path.join(d, e.name)); } catch {}
      const isDir = st ? st.isDirectory() : e.isDirectory();
      out.push({ n: e.name, d: isDir ? 1 : 0, s: isDir || !st ? 0 : st.size, m: st ? Math.round(st.mtimeMs) : 0 });
    }
  };
  await Promise.all(Array.from({ length: 24 }, work));
  out.sort((a, b) => b.d - a.d || a.n.localeCompare(b.n, undefined, { numeric: true, sensitivity: 'base' }));
  const up = path.dirname(d);
  return { path: d, parent: up === d ? '' : up, items: out, more: ents.length > max };
}
async function makeFolder(dir, name) {
  const d = checkDir(dir);
  if (!d || !validName(name)) throw new Error('bad name');
  const p = path.join(d, name);
  await fsp.mkdir(p);
  return p;
}
async function renameItem(dir, name, to) {
  const d = checkDir(dir);
  if (!d || !validName(name) || !validName(to)) throw new Error('bad name');
  const a = path.join(d, name), b = path.join(d, to);
  if (a.toLowerCase() !== b.toLowerCase() && fs.existsSync(b)) throw new Error('exists');
  await fsp.rename(a, b);
  return b;
}
// Full paths of `names` inside `dir` (for delete / open / download), only plain names.
function itemPaths(dir, names) {
  const d = checkDir(dir);
  if (!d || !Array.isArray(names)) return [];
  return names.filter(validName).slice(0, 500).map((n) => path.join(d, n));
}

// ---------------------------------------------------------------- file clipboard (Windows)
function ps(script, env = {}) {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 15000, env: { ...process.env, ...env }, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout) => (err ? reject(err) : resolve(String(stdout).trim())));
  });
}
async function getClipboardFiles() {
  if (process.platform !== 'win32') return [];
  try {
    // Another program (or the clipboard sync of a session) may have the clipboard open for a moment:
    // try again for up to 2 seconds instead of failing.
    const out = await ps(
      '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; ' +
      '$l = $null; for ($i = 0; $i -lt 20; $i++) { try { $l = [System.Windows.Forms.Clipboard]::GetFileDropList(); break } catch { Start-Sleep -Milliseconds 100 } }; ' +
      'ConvertTo-Json -Compress -InputObject @($l)'
    );
    if (!out) return [];
    const v = JSON.parse(out);
    return (Array.isArray(v) ? v : [v]).filter((x) => typeof x === 'string' && x);
  } catch (e) {
    lastError = e.message;
    return [];
  }
}
async function setClipboardFiles(paths) {
  if (process.platform !== 'win32' || !paths.length) return false;
  try {
    await ps(
      'Add-Type -AssemblyName System.Windows.Forms; $c = New-Object System.Collections.Specialized.StringCollection; ' +
      '$list = $env:NOVA_PATHS | ConvertFrom-Json; foreach ($p in $list) { [void]$c.Add([string]$p) }; ' +
      // SetDataObject retries by itself (20 x 100 ms) when another program holds the clipboard
      '$d = New-Object System.Windows.Forms.DataObject; $d.SetFileDropList($c); ' +
      '[System.Windows.Forms.Clipboard]::SetDataObject($d, $true, 20, 100)',
      { NOVA_PATHS: JSON.stringify(paths) }
    );
    return true;
  } catch (e) {
    lastError = e.message;
    return false;
  }
}
let lastError = '';
// Cheap check whether the clipboard holds files, without starting PowerShell:
// "files on the clipboard?" (CF_HDROP) + the clipboard's change counter, straight from Windows.
let clipApi = null;
function clipboardFileSignature() {
  if (process.platform !== 'win32') return '';
  try {
    if (!clipApi) {
      const koffi = require('koffi');
      const u32 = koffi.load('user32.dll');
      clipApi = {
        hasFiles: u32.func('bool __stdcall IsClipboardFormatAvailable(uint32 format)'),
        seq: u32.func('uint32 __stdcall GetClipboardSequenceNumber()'),
      };
    }
    return clipApi.hasFiles(15 /* CF_HDROP */) ? 'files:' + clipApi.seq() : '';
  } catch {
    return '';
  }
}

module.exports = {
  expand, openRead, read, closeRead,
  beginBatch, makeDir, openWrite, write, closeWrite, endBatch, abortBatch,
  getClipboardFiles, setClipboardFiles, clipboardFileSignature,
  wipeReceived, clearReceivedLog,
  checkDir, drives, listDir, makeFolder, renameItem, itemPaths, validName,
  lastError: () => lastError,
};
