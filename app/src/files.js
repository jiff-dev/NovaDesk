// File transfer + file clipboard helpers for the main process.
//
// Sending:   expand(paths) -> list of files/folders, then openRead/read/closeRead per file.
// Receiving: beginBatch(purpose, topNames) -> openWrite/write/closeWrite per file -> endBatch.
//   purpose 'drop'  -> saved on the Desktop (drag & drop)
//   purpose 'paste' -> temp folder, then put on the clipboard so Ctrl+V pastes them
//   purpose 'clip'  -> temp folder, then put on the clipboard (copied on the other PC)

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
function beginBatch(purpose, desktopDir) {
  const id = newId();
  const dir = purpose === 'drop' ? desktopDir : path.join(os.tmpdir(), 'NovaDesk', id);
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
  if (w) await w.fh.write(Buffer.from(buf));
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
  const temp = b.purpose !== 'drop'; // drop -> Desktop; paste/clip -> our temp folder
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
    const out = await ps(
      '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; ' +
      '$l = [System.Windows.Forms.Clipboard]::GetFileDropList(); ConvertTo-Json -Compress -InputObject @($l)'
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
      '[System.Windows.Forms.Clipboard]::SetFileDropList($c)',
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
  lastError: () => lastError,
};
