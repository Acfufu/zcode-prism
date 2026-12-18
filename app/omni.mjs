// omni.mjs — local read-only streaming gateway for the Omni workbench.
// Binds 127.0.0.1 on a random port with a per-run random token; serves file
// metadata, HTTP Range streaming, and the workbench page. Local-only tool:
// every request must carry the token, every path must resolve to a regular
// local file outside the sensitive-path guard lists. No external deps.
import { spawn } from 'node:child_process';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { translateText, MAX_INFLIGHT, mtAdmit, mtRunRound, mtRetry, mtRelease, mtRecoveryState } from './translate.mjs';

const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
export const OMNI_GATEWAY_VERSION = '0.11.0';

const DEFAULT_HEAD_BYTES = 256 * 1024;
const MAX_TEXT_SLICE_BYTES = 2 * 1024 * 1024;
const BINARY_PROBE_BYTES = 4096;

/* ---- free-MT task registry (recovery contract §4.1) --------------------
 * Ownership ids come from the page and only bind a result to a task — the
 * gateway token/Host/Origin gate is what protects the endpoint, so these are
 * attribution markers, never credentials. The registry is bounded, stores no
 * text, and a retired key outlives its entry so a late submit cannot
 * resurrect a task the user already dropped. */
const THOUGHT_TASK_MAX = 64;
const THOUGHT_TASK_TTL_MS = 15 * 60_000;
const THOUGHT_RETIRE_MS = 60_000;
const THOUGHT_ID_RE = /^[A-Za-z0-9._:-]{1,64}$/;
const THOUGHT_ID_FIELDS = ['ownerId', 'generation', 'sessionId', 'taskId', 'chunkId',
  'requestId', 'expectedCycleId', 'actionId'];

/* ---- kinds & mimes (v1 surface) ---------------------------------------- */
/* Kinds drive the workbench page layout; anything not listed lands in the
 * generic binary fallback. `.svg` keeps its own kind: rendered via <img>
 * (script-less context) rather than inline. */

const MIME_BY_EXT = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime',
  '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.opus': 'audio/opus', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.ico': 'image/x-icon', '.avif': 'image/avif', '.bmp': 'image/bmp',
  '.pdf': 'application/pdf',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.csv': 'text/csv', '.tsv': 'text/tab-separated-values',
  '.jsonl': 'application/x-ndjson', '.ndjson': 'application/x-ndjson',
  '.html': 'text/html', '.htm': 'text/html',
  '.json': 'application/json', '.xml': 'application/xml',
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.cjs': 'text/javascript',
  '.css': 'text/css', '.ts': 'text/plain',
  '.md': 'text/markdown', '.markdown': 'text/markdown',
  '.txt': 'text/plain', '.log': 'text/plain', '.yml': 'text/yaml', '.yaml': 'text/yaml',
  '.toml': 'text/plain', '.ini': 'text/plain', '.sh': 'text/x-shellscript',
  '.py': 'text/x-python', '.rs': 'text/plain', '.go': 'text/plain',
  '.c': 'text/plain', '.h': 'text/plain', '.cpp': 'text/plain', '.hpp': 'text/plain',
  '.java': 'text/plain', '.kt': 'text/plain', '.rb': 'text/plain', '.php': 'text/plain',
  '.sql': 'text/plain', '.mmd': 'text/plain', '.srt': 'text/plain', '.vtt': 'text/plain',
};

const KIND_BY_EXT = {
  '.mp4': 'video', '.m4v': 'video', '.mov': 'video', '.webm': 'video',
  '.mkv': 'video', '.avi': 'video', '.ogv': 'video',
  '.mp3': 'audio', '.wav': 'audio', '.ogg': 'audio', '.opus': 'audio',
  '.m4a': 'audio', '.aac': 'audio', '.flac': 'audio',
  '.svg': 'svg',
  '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.webp': 'image',
  '.gif': 'image', '.ico': 'image', '.avif': 'image', '.bmp': 'image',
  '.pdf': 'pdf',
  '.ttf': 'font', '.otf': 'font', '.woff': 'font', '.woff2': 'font',
  '.csv': 'table', '.tsv': 'table', '.jsonl': 'table', '.ndjson': 'table',
  '.html': 'html', '.htm': 'html',
};

export function detectKind(filePath, mime = '') {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (KIND_BY_EXT[ext]) return KIND_BY_EXT[ext];
  const m = String(mime || '').toLowerCase();
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  if (m.startsWith('image/')) return 'image';
  if (m === 'application/pdf') return 'pdf';
  if (m.startsWith('font/') || m === 'application/font-woff' || m === 'application/x-font-ttf') return 'font';
  if (m.startsWith('text/')) return 'text';
  return 'binary';
}

export function lookupMime(filePath, isBinary = false) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  const m = MIME_BY_EXT[ext];
  if (m) return isBinary && m.startsWith('text/') ? m.replace(/^text\//, 'text/').split(';')[0] + '; charset=utf-8' : m;
  return 'application/octet-stream';
}

/* ---- path guards -------------------------------------------------------- */
/* Defense in depth for a token-authed local file server: credentials and
 * key material never stream, no matter what the query says. */

const SENSITIVE_DIR_SEGS = new Set([
  '.ssh', '.aws', '.gnupg', '.kube', '.password-store', '.config/gcloud',
  '.zcode', '.docker',
]);
const SENSITIVE_EXTS = new Set(['.pem', '.key', '.pfx', '.p12', '.kdbx', '.jks', '.keystore', '.ppk', '.ovpn', '.crt']);
const SENSITIVE_NAMES = new Set([
  '.env', '.netrc', '.git-credentials', '.npmrc', '.pypirc', '.pgpass',
  '.zsh_history', '.bash_history', '.sh_history', '.python_history', '.node_repl_history',
  'credentials.json', 'id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa',
  'authorized_keys', 'known_hosts', 'secring.gpg', 'kubeconfig',
]);

export function stripPathDecorations(raw) {
  let s = String(raw || '').trim();
  // chat mention prefix (`@/Users/..`, `@C:\\Users\\..`); an absolute path
  // behind `@` is unambiguous. The drive-letter form has to be accepted too —
  // a Windows user pastes `@C:\Users\me\a.ts` and the `@` used to survive
  // because only `/` counted as absolute, so /meta answered 404.
  if (s.startsWith('@') && /^(?:\/|[A-Za-z]:[\\/])/.test(s.slice(1).trimStart())) s = s.slice(1).trimStart();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  if (/^file:\/\//i.test(s)) {
    try { s = decodeURIComponent(s.slice(7)); } catch { s = s.slice(7); }
  }
  // renderer-side code has no business knowing the home path; expand here
  if (s === '~') s = homedir();
  else if (s.startsWith('~/')) s = path.join(homedir(), s.slice(2));
  return s;
}

function isSensitivePath(absPath) {
  const segs = String(absPath || '').normalize('NFC').split(path.sep);
  const base = segs[segs.length - 1].toLowerCase();
  const ext = path.extname(base);
  if (SENSITIVE_NAMES.has(base) || /^\.env(?:\..+)?$/.test(base)) return true;
  if (SENSITIVE_EXTS.has(ext)) return true;
  const norm = segs.join('/').toLowerCase();
  if (norm.includes('/.config/gcloud/') || norm.endsWith('/.config/gcloud')) return true;
  return segs.some((seg) => SENSITIVE_DIR_SEGS.has(seg.toLowerCase()));
}

/* Remote-share shapes (UNC / SMB) have no business on a macOS loopback
 * gateway; reject before touching the filesystem. */
function isRemoteSharePath(raw) {
  const s = String(raw || '');
  return /^\\\\/.test(s) || /^file:\/\/[^/]/i.test(s) || /\0/.test(s);
}

/* Resolve a query-supplied path to a vetted local regular file.
 * Throws {statusCode} errors; the caller turns them into JSON replies. */
async function vetFile(absPath) {
  if (!absPath) { const e = new Error('Missing path'); e.statusCode = 400; throw e; }
  if (isRemoteSharePath(absPath)) { const e = new Error('Remote share path blocked'); e.statusCode = 403; throw e; }
  if (isSensitivePath(absPath)) { const e = new Error('Sensitive file blocked'); e.statusCode = 403; throw e; }
  let real;
  try {
    real = await fs.promises.realpath(absPath);
  } catch (e) {
    const err = new Error('File not found'); err.statusCode = 404; throw err;
  }
  if (isSensitivePath(real)) { const e = new Error('Sensitive file blocked'); e.statusCode = 403; throw e; }
  const st = await fs.promises.stat(real).catch(() => null);
  if (!st || !st.isFile()) { const e = new Error('Not a regular file'); e.statusCode = 400; throw e; }
  return { real, st };
}

/* Vet an /open-with target path: files go through vetFile(), and directory
 * targets re-run sensitive-path + realpath containment + isDirectory(). */
async function vetOpenWithTarget(rawInput) {
  if (typeof rawInput !== 'string' || !rawInput.trim()) {
    const e = new Error('Missing path'); e.statusCode = 400; throw e;
  }
  if (isRemoteSharePath(rawInput)) {
    const e = new Error('Remote share path blocked'); e.statusCode = 403; throw e;
  }
  const abs = stripPathDecorations(rawInput);
  try {
    const vetted = await vetFile(abs);
    return { real: vetted.real, st: vetted.st, isDir: false };
  } catch (err) {
    if (!(err && err.statusCode === 400 && err.message === 'Not a regular file')) {
      throw err;
    }
  }
  if (isSensitivePath(abs)) {
    const e = new Error('Sensitive path blocked'); e.statusCode = 403; throw e;
  }
  let real;
  try {
    real = await fs.promises.realpath(abs);
  } catch {
    const e = new Error('Path not found'); e.statusCode = 404; throw e;
  }
  if (isSensitivePath(real)) {
    const e = new Error('Sensitive path blocked'); e.statusCode = 403; throw e;
  }
  const st = await fs.promises.stat(real).catch(() => null);
  if (!st || !st.isDirectory()) {
    const e = new Error('Not a regular file or directory'); e.statusCode = 400; throw e;
  }
  return { real, st, isDir: true };
}

/* ---- macOS external editor / terminal whitelist discovery (v0.14.1) ---- */
const OPEN_WITH_CACHE_TTL_MS = 60_000;
const OPEN_WITH_MAX_LINE = 1_000_000;
const OPEN_WITH_APPS = [
  { id: 'cursor', label: 'Cursor', kind: 'editor', style: 'vscode', bundles: ['Cursor.app'], clis: ['Contents/Resources/app/bin/cursor'] },
  { id: 'vscode', label: 'VS Code', kind: 'editor', style: 'vscode', bundles: ['Visual Studio Code.app'], clis: ['Contents/Resources/app/bin/code'] },
  { id: 'vscode-insiders', label: 'VS Code Insiders', kind: 'editor', style: 'vscode', bundles: ['Visual Studio Code - Insiders.app'], clis: ['Contents/Resources/app/bin/code', 'Contents/Resources/app/bin/code-insiders'] },
  { id: 'windsurf', label: 'Windsurf', kind: 'editor', style: 'vscode', bundles: ['Windsurf.app'], clis: ['Contents/Resources/app/bin/windsurf'] },
  { id: 'trae', label: 'Trae', kind: 'editor', style: 'vscode', bundles: ['Trae.app'], clis: ['Contents/Resources/app/bin/trae'] },
  { id: 'zed', label: 'Zed', kind: 'editor', style: 'colon', bundles: ['Zed.app'], clis: ['Contents/MacOS/cli'] },
  { id: 'sublime', label: 'Sublime Text', kind: 'editor', style: 'colon', bundles: ['Sublime Text.app'], clis: ['Contents/SharedSupport/bin/subl'] },
  { id: 'idea', label: 'IntelliJ IDEA', kind: 'editor', style: 'jetbrains', bundles: ['IntelliJ IDEA.app', 'IntelliJ IDEA CE.app', 'IntelliJ IDEA Ultimate.app'], clis: ['Contents/MacOS/idea'] },
  { id: 'pycharm', label: 'PyCharm', kind: 'editor', style: 'jetbrains', bundles: ['PyCharm.app', 'PyCharm CE.app', 'PyCharm Professional.app'], clis: ['Contents/MacOS/pycharm'] },
  { id: 'webstorm', label: 'WebStorm', kind: 'editor', style: 'jetbrains', bundles: ['WebStorm.app'], clis: ['Contents/MacOS/webstorm'] },
  { id: 'goland', label: 'GoLand', kind: 'editor', style: 'jetbrains', bundles: ['GoLand.app'], clis: ['Contents/MacOS/goland'] },
  { id: 'rider', label: 'Rider', kind: 'editor', style: 'jetbrains', bundles: ['Rider.app'], clis: ['Contents/MacOS/rider'] },
  { id: 'clion', label: 'CLion', kind: 'editor', style: 'jetbrains', bundles: ['CLion.app'], clis: ['Contents/MacOS/clion'] },
  { id: 'android-studio', label: 'Android Studio', kind: 'editor', style: 'jetbrains', bundles: ['Android Studio.app'], clis: ['Contents/MacOS/studio'] },
  { id: 'xcode', label: 'Xcode', kind: 'editor', style: 'open-a', bundles: ['Xcode.app'], clis: [] },
  { id: 'iterm', label: 'iTerm', kind: 'terminal', style: 'terminal', bundles: ['iTerm.app'], clis: [] },
  { id: 'ghostty', label: 'Ghostty', kind: 'terminal', style: 'terminal', bundles: ['Ghostty.app'], clis: [] },
  { id: 'warp', label: 'Warp', kind: 'terminal', style: 'terminal', bundles: ['Warp.app'], clis: [] },
  { id: 'wezterm', label: 'WezTerm', kind: 'terminal', style: 'terminal', bundles: ['WezTerm.app'], clis: [] },
  { id: 'kitty', label: 'Kitty', kind: 'terminal', style: 'terminal', bundles: ['kitty.app', 'Kitty.app'], clis: [] },
  { id: 'alacritty', label: 'Alacritty', kind: 'terminal', style: 'terminal', bundles: ['Alacritty.app'], clis: [] },
  { id: 'terminal', label: 'Terminal', kind: 'terminal', style: 'terminal', bundles: ['Terminal.app'], clis: [], extraDirs: ['/System/Applications/Utilities', '/Applications/Utilities'] },
];

let _openWithCache = { key: '', at: 0, entries: [] };

export function clearOpenWithCache() {
  _openWithCache = { key: '', at: 0, entries: [] };
}

function resolveOpenWithEntries(opts = {}) {
  const platform = opts.platform || process.platform;
  if (platform !== 'darwin') return [];
  // Executability is a POSIX mode bit on macOS. Windows has no such bit
  // (statSync().mode & 0o111 is always 0), so the offline suite injects this
  // predicate to keep exercising the whitelist/launch-arg contract there.
  // Production never passes it — the default below is the only shipped path.
  const isExecFile = typeof opts.isExecutable === 'function'
    ? opts.isExecutable
    : (_cliPath, st) => (st.mode & 0o111) !== 0;
  const customDirs = Array.isArray(opts.appsDirs) ? opts.appsDirs : null;
  const baseDirs = customDirs || ['/Applications', path.join(homedir(), 'Applications')];
  const now = typeof opts.now === 'number' ? opts.now : Date.now();
  const key = `${platform}\0${baseDirs.join('\0')}\0${customDirs ? '0' : '1'}`;
  if (!opts.noCache && _openWithCache.key === key && now - _openWithCache.at < OPEN_WITH_CACHE_TTL_MS) {
    return _openWithCache.entries;
  }
  const entries = [];
  for (const spec of OPEN_WITH_APPS) {
    const dirs = customDirs || (spec.extraDirs ? [...baseDirs, ...spec.extraDirs] : baseDirs);
    let found = null;
    for (const dir of dirs) {
      for (const bundle of spec.bundles) {
        const bundlePath = path.join(dir, bundle);
        let st;
        try { st = fs.statSync(bundlePath); } catch { continue; }
        if (!st || !st.isDirectory()) continue;
        if (spec.clis.length === 0) {
          found = { id: spec.id, label: spec.label, kind: spec.kind, style: spec.style, bundlePath, cliPath: null };
          break;
        }
        for (const relCli of spec.clis) {
          const cliPath = path.join(bundlePath, relCli);
          let cst;
          try { cst = fs.statSync(cliPath); } catch { continue; }
          if (cst && cst.isFile() && isExecFile(cliPath, cst)) {
            found = { id: spec.id, label: spec.label, kind: spec.kind, style: spec.style, bundlePath, cliPath };
            break;
          }
        }
        if (found) break;
      }
      if (found) break;
    }
    if (found) entries.push(found);
  }
  _openWithCache = { key, at: now, entries };
  return entries;
}

export function discoverOpenWithApps(opts = {}) {
  return resolveOpenWithEntries(opts).map(({ id, label, kind }) => ({ id, label, kind }));
}

function parseOptionalPosInt(val, name) {
  if (val === undefined || val === null) return null;
  if (typeof val !== 'number' || !Number.isInteger(val) || val < 1 || val > OPEN_WITH_MAX_LINE) {
    const e = new Error(`Invalid ${name}`);
    e.statusCode = 400;
    throw e;
  }
  return val;
}

function buildOpenWithLaunch(entry, realTarget, isDir, line, column) {
  if (entry.kind === 'terminal') {
    const targetDir = isDir ? realTarget : path.dirname(realTarget);
    if (isSensitivePath(targetDir)) {
      const e = new Error('Sensitive directory blocked');
      e.statusCode = 403;
      throw e;
    }
    return { command: '/usr/bin/open', args: ['-a', entry.bundlePath, targetDir] };
  }
  if (entry.style === 'open-a') {
    return { command: '/usr/bin/open', args: ['-a', entry.bundlePath, realTarget] };
  }
  if (entry.style === 'vscode') {
    if (isDir || line == null) return { command: entry.cliPath, args: [realTarget] };
    const loc = column != null ? `${realTarget}:${line}:${column}` : `${realTarget}:${line}`;
    return { command: entry.cliPath, args: ['-g', loc] };
  }
  if (entry.style === 'colon') {
    if (isDir || line == null) return { command: entry.cliPath, args: [realTarget] };
    const loc = column != null ? `${realTarget}:${line}:${column}` : `${realTarget}:${line}`;
    return { command: entry.cliPath, args: [loc] };
  }
  if (entry.style === 'jetbrains') {
    if (isDir || line == null) return { command: entry.cliPath, args: [realTarget] };
    const args = ['--line', String(line)];
    if (column != null) args.push('--column', String(column));
    args.push(realTarget);
    return { command: entry.cliPath, args };
  }
  const e = new Error('Unsupported app style');
  e.statusCode = 400;
  throw e;
}

/* Trim a trailing incomplete UTF-8 sequence so sliced text never ends in
 * U+FFFD when a multibyte char straddles the slice boundary. */
function trimBrokenUtf8Tail(buf) {
  const len = buf.length;
  if (len < 4) return len;
  let cont = 0;
  let i = len - 1;
  while (i >= 0 && cont < 3 && (buf[i] & 0xc0) === 0x80) { cont++; i--; }
  if (i < 0) return len;
  const lead = buf[i];
  if (lead < 0x80) return len;
  let want = 0;
  if (lead >= 0xc2 && lead <= 0xdf) want = 2;
  else if (lead >= 0xe0 && lead <= 0xef) want = 3;
  else if (lead >= 0xf0 && lead <= 0xf4) want = 4;
  else return len;
  return 1 + cont < want ? i : len;
}

/* Open a realpath-vetted file with O_NOFOLLOW and verify fstat dev:ino
 * match the vetted stat so a concurrent symlink/rename swap cannot slip
 * between vetFile() and read/stream. */
export async function openVettedReadFile(realPath, expectedSt = null) {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  let fh;
  try {
    fh = await fs.promises.open(realPath, flags);
  } catch (e) {
    if (e && (e.code === 'ELOOP' || e.code === 'EMLINK')) {
      const err = new Error('Symlink race blocked'); err.statusCode = 403; throw err;
    }
    if (e && e.code === 'ENOENT') {
      const err = new Error('File not found'); err.statusCode = 404; throw err;
    }
    throw e;
  }
  try {
    const fst = await fh.stat();
    if (!fst.isFile()) {
      const err = new Error('Not a regular file'); err.statusCode = 400; throw err;
    }
    if (expectedSt && (fst.dev !== expectedSt.dev || fst.ino !== expectedSt.ino)) {
      const err = new Error('File changed during open'); err.statusCode = 403; throw err;
    }
    return { fh, fst };
  } catch (e) {
    await fh.close().catch(() => {});
    throw e;
  }
}

async function readHeadSlice(absPath, offset, maxBytes) {
  const { real, st } = await vetFile(absPath);
  const ext = path.extname(real).toLowerCase();
  const kind = detectKind(real, lookupMime(real, false));
  // Skip discarded media bytes without bypassing realpath/open/fstat authorization.
  const forcedBinary = kind === 'video' || kind === 'audio' || kind === 'pdf' || kind === 'font'
    || (kind === 'image' && ext !== '.svg');
  const { fh, fst } = await openVettedReadFile(real, st);
  try {
    if (forcedBinary) return { real, st: fst, kind, binary: true };
    const off = Math.min(Math.max(Math.floor(Number(offset) || 0), 0), Math.max(fst.size - 1, 0));
    const cap = Math.min(Math.max(Math.floor(Number(maxBytes) || DEFAULT_HEAD_BYTES), 1), MAX_TEXT_SLICE_BYTES);
    const avail = Math.max(fst.size - off, 0);
    const want = Math.min(avail, cap);
    const buf = Buffer.alloc(want);
    const got = want > 0 ? (await fh.read(buf, 0, want, off)).bytesRead : 0;
    const slice = buf.subarray(0, got);
    // Unlisted extensions still need sniffing: kind 'binary' can contain text.
    let hasNul = false;
    const probe = Math.min(slice.length, BINARY_PROBE_BYTES);
    for (let i = 0; i < probe; i++) if (slice[i] === 0) { hasNul = true; break; }
    const moreLeft = off + got < fst.size;
    let textLen = got;
    if (!hasNul && moreLeft) textLen = trimBrokenUtf8Tail(slice);
    const clean = slice.subarray(0, textLen);
    return {
      real, st: fst, kind, buffer: clean, binary: hasNul, offset: off,
      truncated: off + textLen < fst.size,
      nextOffset: off + textLen < fst.size ? off + textLen : null,
    };
  } finally {
    await fh.close();
  }
}

/* Single-range `bytes=` parsing (suffix / start-end / open-end); multi-range
 * requests collapse to the first spec — media players never need more. */
function parseRange(header, total) {
  if (!header || !header.startsWith('bytes=')) return null;
  if (total <= 0) return { unsat: true };
  const spec = header.slice(6).split(',')[0].trim();
  const m = /^(\d*)-(\d*)$/.exec(spec);
  if (!m || (!m[1] && !m[2])) return { unsat: true };
  let start, end;
  if (!m[1]) {
    const suffix = parseInt(m[2], 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return { unsat: true };
    start = Math.max(0, total - suffix);
    end = total - 1;
  } else {
    start = parseInt(m[1], 10);
    end = m[2] !== '' ? parseInt(m[2], 10) : total - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || end < start) {
      return { unsat: true };
    }
    end = Math.min(end, total - 1);
  }
  return { start, end, length: end - start + 1 };
}

function tokenEquals(expectedHex, given) {
  if (typeof given !== 'string' || given.length !== expectedHex.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(expectedHex, 'utf8'), Buffer.from(given, 'utf8'));
  } catch {
    return false;
  }
}

/* ---- sandbox mounts (v0.8) ------------------------------------------------ */
/* A live HTML preview must let relative sibling references (<img src="./x.png">)
 * resolve — but those walk the URL path, not the query string, so the /stream
 * shape can't serve them. The gateway instead registers the HTML's parent
 * directory as a mount and hands the viewer path-shaped URLs
 * (/sandbox/<id>/<tok>/<rel…>) whose siblings just work.
 *
 * Isolation story:
 *  - the viewer embeds the preview in an iframe sandboxed WITHOUT
 *    allow-same-origin → opaque origin: it cannot touch the gateway page,
 *    its parent, or any storage;
 *  - every file served out of a jail re-passes vetFile (sensitive guard,
 *    regular file) and must realpath-contain inside the registered root, so
 *    `..` and symlink escapes die the same way /stream paths do;
 *  - mount tokens are 192-bit random and path-carried, so relative navigation
 *    (which drops query strings) keeps working;
 *  - mounts are in-memory only (die with the gateway), capped LRU. */
const SANDBOX_MOUNT_CAP = 12;

function registerSandboxMount(map, rootReal) {
  for (const entry of map.values()) {
    if (entry.root === rootReal) { entry.at = Date.now(); return entry; }
  }
  while (map.size >= SANDBOX_MOUNT_CAP) {
    let oldestKey = null;
    let oldestAt = Infinity;
    for (const [k, v] of map) if (v.at < oldestAt) { oldestAt = v.at; oldestKey = k; }
    if (!oldestKey) break;
    map.delete(oldestKey);
  }
  const entry = {
    id: crypto.randomBytes(6).toString('hex'),
    tok: crypto.randomBytes(24).toString('hex'),
    root: rootReal,
    at: Date.now(),
  };
  map.set(entry.id, entry);
  return entry;
}

const FALLBACK_PAGE = (title, msg) =>
  `<!doctype html><meta charset="utf-8"><title>${fbEsc(title)}</title>` +
  `<body style="font:14px/1.6 ui-monospace,monospace;background:#101713;color:#d7e2dc;padding:40px">` +
  `<h1 style="font-size:16px">zcode-prism omni</h1><p>${fbEsc(msg)}</p></body>`;

/* escape for the fallback page only (renderWorkbenchHtml does its own);
 * title/msg carry raw basenames/paths — APFS filenames may hold <>"' and
 * this page is what gets served when the workbench renderer is unavailable */
function fbEsc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export class OmniGateway {
  constructor({ workbenchRenderer, contextRenderer, translate, sessionProvider, contextProvider, openWith, quotaRefresh, transcriptProvider, sandboxTheme, build } = {}) {
    this.token = crypto.randomBytes(32).toString('hex');
    /* what the host process claims it is (C2 version evidence for the settings
     * capability check): { prism, boot, sandbox }. Injected daemon-side; null on
     * a standalone gateway, which then reports unknown instead of a guess. */
    this.build = build && typeof build === 'object' ? build : null;
    this.srv = null;
    this.port = 0;
    this.baseUrl = '';
    this.sockets = new Set();
    this.renderWorkbench = workbenchRenderer || null;
    this.renderContextPage = contextRenderer || null;
    /* per-session telemetry for the payload's fast path on session switches
     * (v0.11): async (sessionId) => { ctx, speed, wsRoot } | null, injected
     * daemon-side (fetchContext/fetchSpeed/fetchWorkspaceRoot with an
     * explicit session id). null → GET /session answers 403 (feature off). */
    this.sessionProvider = sessionProvider || null;
    /* Omni context ledger + events provider (v0.22): async (action, sid, opts) */
    this.contextProvider = typeof contextProvider === 'function' ? contextProvider : null;
    /* manual quota refresh (v0.17.x): async (mode: 'force'|'access') =>
     * { ok, refreshed, reason? }, injected daemon-side (it owns the remote
     * fetchers, the 60s freshness window and the paused gate). null → POST
     * /quota-refresh answers 403 (feature off). */
    this.quotaRefresh = typeof quotaRefresh === 'function' ? quotaRefresh : null;
    /* outline transcript index (v0.24): async (sid, ids) => { ok, turns, … }.
     * The page sends the turn prompt message ids it already lists, so the
     * daemon never has to guess which turns are visible. null → POST
     * /transcript answers 403 (feature off). */
    this.transcriptProvider = typeof transcriptProvider === 'function' ? transcriptProvider : null;
    /* event-driven sandbox theme sync (v0.11.0): async (snapshot) =>
     * { updated, ignored? }. The payload POSTs its fresh sandboxThemeSnapshot()
     * on every theme change; the daemon provider owns the sandbox attach state
     * and the push. null → POST /api/sandbox-theme answers 403 (feature off). */
    this.sandboxTheme = typeof sandboxTheme === 'function' ? sandboxTheme : null;
    /* thought-subtitle translation (v0.6): { glmApiKey, glmModel, allowMock,
     * fetchImpl? } — fetchImpl is a test seam (offline suites stub the
     * engines); production omits it and the engines use globalThis.fetch.
     * null → POST /api/translate answers 403 (feature off). */
    this.translate = translate || null;
    /* external editor/terminal whitelist launcher (v0.14.1): false → 403;
     * { appsDirs?, platform?, spawnImpl?, noCache? } test seams in tests. */
    this.openWith = openWith === false ? false : (openWith && typeof openWith === 'object' ? openWith : {});
    this.thoughtInflight = 0;
    this.thoughtStats = {
      served: 0, errors: 0, busy: 0, cancelled: 0,
      waiting: 0, blocked: 0, exhausted: 0, rounds: 0, outbound: 0, retired: 0,
    };
    this.thoughtTasks = new Map();   // owner/session/task key → live task handle
    this.thoughtRetired = new Map(); // owner/session/task key → retiredAt (TTL)
    this.thoughtActions = new Map(); // retry actionId → { reply, at } (idempotency)
    this.sandboxes = new Map(); // id → { id, tok, root, at } — live HTML preview jails
    this.hits = 0; // total requests served since start (diagnostics/tests)
    this._wbPromise = null;
    this._ctxPromise = null;
  }

  get running() {
    return Boolean(this.srv && this.port > 0);
  }

  info() {
    return { ok: this.running, baseUrl: this.baseUrl, token: this.token, port: this.port, version: OMNI_GATEWAY_VERSION, hits: this.hits };
  }

  async start() {
    if (this.running) return this.info();
    const srv = http.createServer((req, res) => {
      this._handle(req, res).catch(() => {
        try { if (!res.headersSent) { res.writeHead(500); res.end(); } else res.destroy(); } catch {}
      });
    });
    srv.on('connection', (s) => {
      this.sockets.add(s);
      s.on('close', () => this.sockets.delete(s));
    });
    await new Promise((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => resolve());
    });
    this.srv = srv;
    this.port = srv.address().port;
    this.baseUrl = `http://127.0.0.1:${this.port}`;
    return this.info();
  }

  async stop() {
    const srv = this.srv;
    this.srv = null;
    this.port = 0;
    this.baseUrl = '';
    this.sandboxes.clear();
    for (const s of this.sockets) { try { s.destroy(); } catch {} }
    this.sockets.clear();
    if (srv) await new Promise((r) => srv.close(() => r()));
  }

  _authed(req, url) {
    const q = url.searchParams.get('token') || '';
    const h = String(req.headers['x-zprism-token'] || '').trim();
    return tokenEquals(this.token, h || q);
  }

  _headerAuthed(req) {
    const h = String(req.headers['x-zprism-token'] || '').trim();
    return tokenEquals(this.token, h);
  }

  _allowedOrigin(req) {
    const raw = req.headers.origin;
    if (raw === undefined) return { ok: true, header: null };
    const origin = String(raw).trim();
    if (origin === 'null') return { ok: true, header: 'null' };
    if (this.baseUrl && origin === this.baseUrl) return { ok: true, header: origin };
    // Loopback HTTP pages on 127.0.0.1 (local renderer dev server or test
    // harnesses) still require Host:127.0.0.1:<port> + 32B X-ZPrism-Token;
    // external sites, HTTPS, and localhost are rejected against DNS rebinding.
    try {
      const u = new URL(origin);
      if (u.protocol === 'http:' && u.hostname === '127.0.0.1' && !u.username && !u.password && u.origin === origin) {
        return { ok: true, header: origin };
      }
    } catch {}
    return { ok: false, header: null };
  }

  _json(res, code, obj, extra = {}) {
    if (res.headersSent) return;
    const body = Buffer.from(JSON.stringify(obj), 'utf8');
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      ...(res._zpCorsHeaders || { Vary: 'Origin' }),
      ...extra,
    });
    res.end(body);
  }

  async _handle(req, res) {
    try {
      this.hits++;
      const orig = this._allowedOrigin(req);
      res._zpCorsHeaders = orig.header
        ? { 'Access-Control-Allow-Origin': orig.header, Vary: 'Origin' }
        : { Vary: 'Origin' };
      // loopback discipline: the Host header must name this exact listener
      const host = String(req.headers.host || '').trim().toLowerCase();
      if (host !== `127.0.0.1:${this.port}` && host !== '127.0.0.1') {
        return this._json(res, 403, { ok: false, error: 'Bad host' });
      }
      // Browser origin gate: allow non-browser callers (absent Origin),
      // same gateway origin, and opaque file:// / sandboxed frames ('null');
      // reject arbitrary websites before CORS preflight or auth.
      if (!orig.ok) {
        return this._json(res, 403, { ok: false, error: 'Bad origin' });
      }
      // CORS preflight for the payload's token-headered fetches: browsers
      // send OPTIONS without the custom header, so this sits before the
      // auth gate; the actual request still carries the token
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          ...res._zpCorsHeaders,
          'Access-Control-Allow-Methods': 'GET, HEAD, POST',
          'Access-Control-Allow-Headers': 'X-ZPrism-Token, Content-Type',
          'Access-Control-Max-Age': '600',
        });
        res.end();
        return;
      }
      const url = new URL(req.url, this.baseUrl || 'http://127.0.0.1');
      // sandbox mounts self-authorize via their path-carried mount token —
      // the main token must NOT ride these URLs (relative navigation inside
      // the preview iframe drops query strings), so this route family is
      // dispatched before the global gate and vets itself in _sandbox.
      // Raw req.url, NOT url.pathname: WHATWG parsing would normalize %2e
      // dot segments before the jail containment gets to judge them.
      const rawRoute = req.url.split('?')[0];
      if (rawRoute.startsWith('/sandbox/')) {
        return await this._sandbox(req, res, url, rawRoute);
      }
      const route = url.pathname;
      // POST /open-with strictly enforces X-ZPrism-Token header auth and rejects
      // query-carried tokens so hyperlinks or navigation can never trigger it.
      if (route === '/open-with') {
        if (!this._headerAuthed(req) || url.searchParams.has('token')) {
          return this._json(res, 401, { ok: false, error: 'Unauthorized' });
        }
        if (req.method !== 'POST') return this._json(res, 405, { ok: false, error: 'Method not allowed' });
        return await this._openWith(req, res);
      }
      if (!this._authed(req, url)) {
        return this._json(res, 401, { ok: false, error: 'Unauthorized' });
      }

      if (route === '/api/translate') {
        if (req.method !== 'POST') return this._json(res, 405, { ok: false, error: 'Method not allowed' });
        return await this._apiTranslate(req, res);
      }
      if (route === '/quota-refresh') {
        if (req.method !== 'POST') return this._json(res, 405, { ok: false, error: 'Method not allowed' });
        return await this._quotaRefresh(req, res);
      }
      // POST /transcript: the body carries the turn ids, so this cannot be a
      // link-navigable GET (a page load must never trigger a DB scan).
      if (route === '/transcript') {
        if (req.method !== 'POST') return this._json(res, 405, { ok: false, error: 'Method not allowed' });
        return await this._transcript(req, res);
      }
      // POST /api/sandbox-theme: the payload's event-driven theme push that
      // replaces the daemon's 800ms sandbox-theme poll. The body is the full
      // snapshot; the daemon provider owns attach/active gating + sig dedupe.
      if (route === '/api/sandbox-theme') {
        if (req.method !== 'POST') return this._json(res, 405, { ok: false, error: 'Method not allowed' });
        return await this._sandboxTheme(req, res);
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return this._json(res, 405, { ok: false, error: 'Method not allowed' });
      }

      if (route === '/health') {
        /* `build` is the daemon's own claim, never a running-version measurement:
         * the settings capability check keeps it in a separate row from the
         * version the live document proves about itself. */
        return this._json(res, 200, { ok: true, version: OMNI_GATEWAY_VERSION, build: this.build });
      }

      if (route === '/open-with/apps') {
        return this._openWithApps(req, res);
      }
      if (route === '/session') {
        return await this._session(req, res, url);
      }
      if (route === '/meta') {
        return await this._meta(req, res, url);
      }
      if (route === '/stream') {
        return await this._stream(req, res, url);
      }
      if (route === '/viewer') {
        return await this._viewer(req, res, url);
      }
      if (route === '/context') {
        return await this._contextPage(req, res, url);
      }
      if (route === '/api/ctx/summary') {
        return await this._ctxApi(req, res, url, 'summary');
      }
      if (route === '/api/ctx/step') {
        return await this._ctxApi(req, res, url, 'step');
      }
      if (route === '/api/ctx/item') {
        return await this._ctxApi(req, res, url, 'item');
      }
      if (route === '/api/ctx/events') {
        return await this._ctxApi(req, res, url, 'events');
      }
      return this._json(res, 404, { ok: false, error: 'No such route' });
    } catch (err) {
      const code = err && err.statusCode ? err.statusCode : 500;
      return this._json(res, code, { ok: false, error: (err && err.message) || 'Internal error' });
    }
  }

  /* POST /api/translate — thought-subtitle translation. Body (JSON, ≤32KB):
   * { text, target?, engine? }. Engine-side only: API keys never leave the
   * daemon. Gateway-wide concurrency cap keeps a streaming burst from
   * stampeding the upstream engines. */
  _readBody(req, cap = 32 * 1024) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      let over = false;
      req.on('data', (c) => {
        size += c.length;
        if (size > cap) { over = true; return; } // drain the rest; reply after end
        if (!over) chunks.push(c);
      });
      req.on('end', () => {
        if (over) { const e = new Error('Body too large'); e.statusCode = 413; reject(e); return; }
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
      req.on('error', reject);
    });
  }

  /* Validates every attribution field the page may send. Returns null when a
   * supplied value is malformed (the request is rejected before any outbound
   * work), or an object whose absent keys stay undefined — a caller cannot
   * claim another window's task by guessing a key it never sent. */
  _thoughtIds(body) {
    const out = {};
    for (const field of THOUGHT_ID_FIELDS) {
      const raw = body[field];
      if (raw === undefined || raw === null || raw === '') continue;
      if (typeof raw !== 'string' && typeof raw !== 'number') return null;
      const s = String(raw);
      if (!THOUGHT_ID_RE.test(s)) return null;
      out[field] = s;
    }
    return out;
  }

  _thoughtKey(ids) {
    if (!ids.taskId) return null;
    return (ids.ownerId || '-') + ' ' + (ids.sessionId || '-') + ' ' + ids.taskId;
  }

  /* The actionId ledger is scoped by the task key, not by actionId alone:
   * THOUGHT_ID_RE allows the same string across windows, so a bare actionId
   * would let window B replay window A's success answer and never run its own
   * recovery round. Task ids cannot contain spaces, so this key is unambiguous. */
  _thoughtActionKey(ids) {
    const key = this._thoughtKey(ids);
    return key ? `${key} #${ids.actionId}` : null;
  }

  _thoughtBound(map, key, value) {
    map.delete(key);
    map.set(key, value);
    while (map.size > THOUGHT_TASK_MAX) map.delete(map.keys().next().value);
  }

  _thoughtPrune(now) {
    for (const [k, t] of this.thoughtTasks) {
      if (now - t.at > THOUGHT_TASK_TTL_MS || (t.ctrl && t.ctrl.signal.aborted && t.state === 'retired')) this.thoughtTasks.delete(k);
    }
    for (const [k, at] of this.thoughtRetired) if (now - at > THOUGHT_RETIRE_MS) this.thoughtRetired.delete(k);
    for (const [k, v] of this.thoughtActions) if (now - v.at > THOUGHT_RETIRE_MS) this.thoughtActions.delete(k);
  }

  _thoughtTask(key, ids) {
    const t = this.thoughtTasks.get(key) || {
      key, ownerId: ids.ownerId || null, generation: ids.generation || null,
      sessionId: ids.sessionId || null, taskId: ids.taskId, chunkId: ids.chunkId || null,
      state: 'pending', ctrl: null, cycleId: null, rounds: 0, at: Date.now(),
    };
    t.chunkId = ids.chunkId || t.chunkId;
    t.requestId = ids.requestId || null;
    t.at = Date.now();
    this._thoughtBound(this.thoughtTasks, key, t);
    return t;
  }

  /* Maps a recovery status onto an HTTP answer the page can act on. A wait is
   * never dressed up as an upstream fault: `waiting`/`blocked` are 202, local
   * admission is 429, and only a spent budget answers 503. */
  _thoughtBody(out) {
    const st = out.status;
    const body = { ok: st === 'result', status: st };
    if (st === 'result') {
      body.translated = out.translated;
      body.engine = out.engine;
      body.cached = out.cached === true;
      body.skipped = out.skipped === true;
      if (out.transport) body.transport = out.transport;
    } else {
      if (out.errorClass) body.errorClass = out.errorClass;
      if (out.error) body.error = out.error;
      if (out.retryAfterMs != null) body.retryAfterMs = out.retryAfterMs;
    }
    if (out.cycleId) body.cycleId = out.cycleId;
    if (out.attempt != null) body.attempt = out.attempt;
    if (out.roundsLeft != null) body.roundsLeft = out.roundsLeft;
    if (out.waitMs != null) body.waitMs = out.waitMs;
    if (out.nextAllowedAt != null) body.nextAllowedAt = out.nextAllowedAt;
    if (out.deadlineAt != null) body.deadlineAt = out.deadlineAt;
    return body;
  }

  _thoughtCode(out) {
    const st = out.status;
    if (st === 'result') return 200;
    if (st === 'waiting' || st === 'blocked') return 202;
    if (st === 'busy') return 429;
    if (st === 'exhausted') return 503;
    if (st === 'cancelled') return 499;
    return out.statusCode === 504 ? 504 : (out.statusCode || 502);
  }

  _thoughtReply(res, out) {
    return this._json(res, this._thoughtCode(out), this._thoughtBody(out));
  }

  async _apiTranslate(req, res) {
    if (!this.translate) return this._json(res, 403, { ok: false, error: 'Translate disabled' });
    let body;
    try {
      body = JSON.parse(await this._readBody(req) || '{}');
    } catch (err) {
      return this._json(res, err.statusCode || 400, { ok: false, error: 'Bad JSON body' });
    }
    const ids = this._thoughtIds(body);
    if (!ids) return this._json(res, 400, { ok: false, status: 'error', errorClass: 'input', error: 'Bad task field' });
    const op = body.op === 'cancel' || body.op === 'retry' ? body.op : 'submit';
    this._thoughtPrune(Date.now());
    if (op === 'cancel') return this._thoughtCancel(res, ids);
    if (op === 'retry') return this._thoughtRetry(req, res, body, ids);

    const key = this._thoughtKey(ids);
    if (key && this.thoughtRetired.has(key)) {
      // retired by the page: no outbound, no resurrection of the old task
      return this._json(res, 409, { ok: false, status: 'error', errorClass: 'retired', error: 'Task retired' });
    }
    if (key && this.thoughtTasks.get(key)?.state === 'running') {
      // one round per task at a time; this is local admission, not a fault
      this.thoughtStats.busy++;
      return this._json(res, 429, { ok: false, status: 'busy', errorClass: 'busy', error: 'Task round in flight' });
    }
    const opts = {
      text: body.text,
      target: body.target,
      engine: body.engine,
      contextPrev: body.contextPrev,
      allowMock: this.translate.allowMock === true,
      glmApiKey: this.translate.glmApiKey,
      glmModel: this.translate.glmModel,
      fetchImpl: this.translate.fetchImpl,
    };
    /* Admission runs before an upstream slot is taken, so a shared wait costs
     * the fleet nothing: waiting requests never hold one of the two slots that
     * healthy concurrent translation needs. */
    const dec = mtAdmit(opts);
    if (dec.budget && !dec.proceed) {
      if (this.thoughtStats[dec.status] !== undefined) this.thoughtStats[dec.status]++;
      // the refusal carries a cycleId the page may retry against, so the task
      // must exist for that retry's liveness gate even though nothing ran
      if (key) this._thoughtTask(key, ids).state = 'pending';
      return this._thoughtReply(res, dec);
    }
    if (this.thoughtInflight >= MAX_INFLIGHT) {
      // a lease was claimed for a round that will not run: hand it straight back
      if (dec.budget && dec.ticket) mtRelease(dec.ticket);
      this.thoughtStats.busy++;
      if (key) this._thoughtTask(key, ids).state = 'pending';
      // local admission, not an upstream fault: the page must not count it as
      // a channel failure when it decides whether to back off
      return this._json(res, 429, { ok: false, status: 'busy', error: 'Busy', errorClass: 'busy' });
    }
    this.thoughtInflight++;
    /* The page owns the task. When it goes away — subtitle off, session switch,
     * hot upgrade, navigation — nobody will read the answer, so the upstream
     * request is torn down rather than run to completion. */
    const ctrl = new AbortController();
    opts.signal = ctrl.signal;
    const onPageGone = () => { if (!res.writableEnded) ctrl.abort(); };
    res.once('close', onPageGone);
    let task = null;
    if (key) {
      task = this._thoughtTask(key, ids);
      task.ctrl = ctrl;
      task.state = 'running';
      task.cycleId = dec.ticket ? dec.ticket.cycleId : task.cycleId;
    }
    try {
      let out;
      if (dec.budget) {
        this.thoughtStats.rounds++;
        out = await mtRunRound(dec.ticket, opts);
        this.thoughtStats.outbound += (out.calls ? out.calls.length : 0);
      } else {
        out = await this._thoughtRaw(opts);
      }
      if (task) {
        task.ctrl = null;
        task.state = out.status === 'result' ? 'done' : 'pending';
        if (out.status === 'result') this.thoughtTasks.delete(key);
      }
      if (out.status === 'cancelled') {
        // the page owns the task and is gone: no reader left, so drop the
        // socket instead of replying to nobody
        this.thoughtStats.cancelled++;
        if (!res.writableEnded) res.destroy();
        return undefined;
      }
      if (out.status === 'result') { this.thoughtStats.served++; return this._thoughtReply(res, out); }
      if (out.status === 'error') this.thoughtStats.errors++;
      return this._thoughtReply(res, out);
    } finally {
      res.removeListener('close', onPageGone);
      this.thoughtInflight--;
      if (task && task.state === 'running') { task.state = 'pending'; task.ctrl = null; }
    }
  }

  /* The raw engine layer, for cache/skip/mock/GLM answers that are not channel
   * evidence. Errors are classified here instead of travelling as prose. */
  async _thoughtRaw(opts) {
    try {
      const out = await translateText(opts);
      return { budget: false, status: 'result', ...out };
    } catch (err) {
      const cls = (err && err.errorClass) || 'network';
      return {
        budget: false,
        status: cls === 'cancelled' ? 'cancelled' : 'error',
        errorClass: cls,
        statusCode: err && err.statusCode ? err.statusCode : (cls === 'timeout' ? 504 : 502),
        retryAfterMs: err && err.retryAfterMs != null ? err.retryAfterMs : null,
        error: (err && err.message) || 'Translate failed',
      };
    }
  }

  /* Cancels exactly one task: the owner/session/task key scopes it, so closing
   * window A never retires the round window B is waiting on. */
  _thoughtCancel(res, ids) {
    const key = this._thoughtKey(ids);
    if (!key) return this._json(res, 400, { ok: false, status: 'error', errorClass: 'input', error: 'cancel needs a taskId' });
    const t = this.thoughtTasks.get(key);
    if (t) {
      t.state = 'retired';
      t.at = Date.now();
      if (t.ctrl) { try { t.ctrl.abort(); } catch { /* already settled */ } }
      else this.thoughtTasks.delete(key);
    }
    this._thoughtBound(this.thoughtRetired, key, Date.now());
    this.thoughtStats.retired++;
    return this._json(res, 200, { ok: true, status: 'cancelled', taskId: ids.taskId });
  }

  /* The single shared recovery action (subtitle hint and settings diagnostics
   * both land here). It answers a specific cycle, is idempotent per action id,
   * and refuses to run without a live task — so it never sends test text and
   * never revives a retired task. */
  async _thoughtRetry(req, res, body, ids) {
    const key = this._thoughtKey(ids);
    if (!key) return this._json(res, 400, { ok: false, status: 'error', errorClass: 'input', error: 'retry needs a taskId' });
    /* A replayed action id is the same click arriving twice, so it is answered
     * from the ledger before any liveness gate: the task it retired is exactly
     * why the page may be re-sending it. */
    if (ids.actionId) {
      const akey = this._thoughtActionKey(ids);
      const seen = akey ? this.thoughtActions.get(akey) : null;
      if (seen) { seen.at = Date.now(); return this._json(res, seen.code, seen.reply); }
    }
    if (this.thoughtRetired.has(key) || !this.thoughtTasks.has(key)) {
      return this._json(res, 409, { ok: false, status: 'error', errorClass: 'retired', error: 'No live task to retry' });
    }
    if (!ids.expectedCycleId) {
      return this._json(res, 400, { ok: false, status: 'error', errorClass: 'input', error: 'retry needs expectedCycleId' });
    }
    const opts = {
      text: body.text,
      target: body.target,
      engine: body.engine || 'mt',
      contextPrev: body.contextPrev,
      fetchImpl: this.translate.fetchImpl,
      glmApiKey: this.translate.glmApiKey,
      glmModel: this.translate.glmModel,
      allowMock: this.translate.allowMock === true,
    };
    const dec = mtRetry(opts, ids.expectedCycleId);
    if (this.thoughtStats[dec.status] !== undefined && !dec.proceed) this.thoughtStats[dec.status]++;
    if (!dec.proceed) return this._thoughtReply(res, dec);
    if (this.thoughtInflight >= MAX_INFLIGHT) {
      mtRelease(dec.ticket);
      this.thoughtStats.busy++;
      return this._json(res, 429, { ok: false, status: 'busy', errorClass: 'busy', error: 'Busy' });
    }
    this.thoughtInflight++;
    const ctrl = new AbortController();
    opts.signal = ctrl.signal;
    const onPageGone = () => { if (!res.writableEnded) ctrl.abort(); };
    res.once('close', onPageGone);
    const task = this._thoughtTask(key, ids);
    task.ctrl = ctrl;
    task.state = 'running';
    try {
      this.thoughtStats.rounds++;
      const out = await mtRunRound(dec.ticket, opts);
      this.thoughtStats.outbound += (out.calls ? out.calls.length : 0);
      task.ctrl = null;
      task.state = out.status === 'result' ? 'done' : 'pending';
      if (out.status === 'result') this.thoughtTasks.delete(key);
      if (out.status === 'cancelled') {
        this.thoughtStats.cancelled++;
        if (!res.writableEnded) res.destroy();
        return undefined;
      }
      if (out.status === 'result') this.thoughtStats.served++;
      else if (out.status === 'error') this.thoughtStats.errors++;
      else if (this.thoughtStats[out.status] !== undefined) this.thoughtStats[out.status]++;
      const code = this._thoughtCode(out);
      const reply = this._thoughtBody(out);
      if (ids.actionId) {
        const akey = this._thoughtActionKey(ids);
        if (akey) this._thoughtBound(this.thoughtActions, akey, { reply, code, at: Date.now() });
      }
      return this._json(res, code, reply);
    } finally {
      res.removeListener('close', onPageGone);
      this.thoughtInflight--;
      if (task.state === 'running') { task.state = 'pending'; task.ctrl = null; }
    }
  }

  /* POST /quota-refresh — manual quota/reset refresh from the payload's ↻
   * button (`mode:"force"`) or the popover-open access pull (`mode:"access"`).
   * Body ≤32KB JSON. The daemon provider owns every policy decision (5s/15s
   * throttles live page-side, the 60s freshness window and the paused gate
   * live daemon-side); the gateway only validates shape and relays the
   * provider's { ok, refreshed, reason } verdict. */
  async _quotaRefresh(req, res) {
    if (!this.quotaRefresh) return this._json(res, 403, { ok: false, error: 'Quota refresh disabled' });
    let body;
    try {
      body = JSON.parse(await this._readBody(req) || '{}');
    } catch (err) {
      return this._json(res, err.statusCode || 400, { ok: false, error: 'Bad JSON body' });
    }
    const mode = body && typeof body === 'object' && !Array.isArray(body) ? body.mode : null;
    if (mode !== 'force' && mode !== 'access') {
      return this._json(res, 400, { ok: false, error: 'Bad mode' });
    }
    let out;
    try {
      out = await this.quotaRefresh(mode);
    } catch {
      return this._json(res, 500, { ok: false, error: 'Quota refresh failed' });
    }
    const reason = out && typeof out.reason === 'string' ? out.reason : null;
    /* `ok` means the protocol ran, `refreshed` means every applied source
     * landed, and `disposition` is what the button should actually say. The
     * refreshId ties the answer to the round that produced it, so a background
     * cycle cannot be mistaken for the user's own click. */
    const disposition = typeof (out && out.disposition) === 'string' ? out.disposition : (out && out.refreshed ? 'completed' : null);
    const relay = {
      ok: true,
      refreshed: Boolean(out && out.refreshed === true),
      reason,
      disposition,
      refreshId: out && typeof out.refreshId === 'string' ? out.refreshId : null,
      pending: Boolean(out && out.pending === true),
    };
    if (out && out.sources && typeof out.sources === 'object') relay.sources = out.sources;
    return this._json(res, 200, relay);
  }

  /* POST /api/sandbox-theme — event-driven sandbox theme sync (v0.11.0).
   * Body ≤32KB JSON: the payload's sandboxThemeSnapshot(). Shape-only
   * validation (no eval): plain object with non-empty string sig, string
   * theme, boolean dark and object scopes/vars. The daemon provider decides
   * whether the snapshot is accepted (attached/active + sig changed). */
  async _sandboxTheme(req, res) {
    if (!this.sandboxTheme) return this._json(res, 403, { ok: false, error: 'Sandbox theme disabled' });
    let body;
    try {
      body = JSON.parse((await this._readBody(req)) || '{}');
    } catch (err) {
      return this._json(res, err.statusCode || 400, { ok: false, error: 'Bad JSON body' });
    }
    const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
    if (
      !isObj(body) ||
      typeof body.sig !== 'string' || !body.sig || body.sig.length > 256 ||
      typeof body.theme !== 'string' || !body.theme || body.theme.length > 64 ||
      typeof body.dark !== 'boolean' ||
      !isObj(body.scopes) || !isObj(body.vars)
    ) {
      return this._json(res, 400, { ok: false, error: 'Bad snapshot' });
    }
    let out;
    try {
      out = await this.sandboxTheme(body);
    } catch {
      return this._json(res, 500, { ok: false, error: 'Sandbox theme failed' });
    }
    return this._json(res, 200, {
      ok: true,
      updated: Boolean(out && out.updated === true),
      ignored: Boolean(out && out.ignored === true),
    });
  }

  _discoverOpenWithEntries() {
    if (this.openWith === false) return [];
    const opts = {};
    if (this.openWith.appsDirs) opts.appsDirs = this.openWith.appsDirs;
    if (this.openWith.platform) opts.platform = this.openWith.platform;
    if (this.openWith.noCache) opts.noCache = true;
    // Test seam: the suite injects the POSIX exec-bit predicate because Windows
    // has no such mode bit. Production never sets it (see resolveOpenWithEntries).
    if (typeof this.openWith.isExecutable === 'function') opts.isExecutable = this.openWith.isExecutable;
    return resolveOpenWithEntries(opts);
  }

  _openWithApps(req, res) {
    if (this.openWith === false) {
      return this._json(res, 403, { ok: false, error: 'Open-with disabled' });
    }
    const apps = this._discoverOpenWithEntries().map(({ id, label, kind }) => ({ id, label, kind }));
    return this._json(res, 200, { ok: true, apps });
  }

  async _openWith(req, res) {
    if (this.openWith === false) {
      return this._json(res, 403, { ok: false, error: 'Open-with disabled' });
    }
    let body;
    try {
      body = JSON.parse(await this._readBody(req, 16 * 1024) || '{}');
    } catch (err) {
      return this._json(res, err.statusCode || 400, { ok: false, error: 'Bad JSON body' });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return this._json(res, 400, { ok: false, error: 'Bad JSON body' });
    }
    const appId = typeof body.appId === 'string' ? body.appId.trim() : '';
    if (!appId) {
      return this._json(res, 400, { ok: false, error: 'Missing appId' });
    }
    const entry = this._discoverOpenWithEntries().find((a) => a.id === appId);
    if (!entry) {
      return this._json(res, 400, { ok: false, error: 'Unknown or unavailable appId' });
    }
    const line = parseOptionalPosInt(body.line, 'line');
    const column = parseOptionalPosInt(body.column, 'column');
    if (column !== null && line === null) {
      return this._json(res, 400, { ok: false, error: 'column requires line' });
    }
    const target = await vetOpenWithTarget(body.path);
    const { command, args } = buildOpenWithLaunch(entry, target.real, target.isDir, line, column);
    const spawnFn = this.openWith.spawnImpl || spawn;
    try {
      const child = spawnFn(command, args, { detached: true, stdio: 'ignore', shell: false });
      if (child && typeof child.on === 'function') child.on('error', () => {});
      if (child && typeof child.unref === 'function') child.unref();
    } catch {
      return this._json(res, 500, { ok: false, error: 'Launch failed' });
    }
    return this._json(res, 200, {
      ok: true,
      appId: entry.id,
      kind: entry.kind,
      line: target.isDir ? null : line,
      column: target.isDir ? null : column,
    });
  }

  /* GET /session?sessionId=sess_… — per-session telemetry snapshot for the
   * payload's fast path on session switches (v0.11). The provider runs
   * daemon-side; the page only ever sees its own session's aggregates
   * (ctx/speed/wsRoot), never db paths or ids beyond the requested one.
   * Session ids are format-checked (sess_<uuid-ish>) — anything else is a
   * flat 400 before the provider is touched. */
  async _session(req, res, url) {
    if (!this.sessionProvider) {
      return this._json(res, 403, { ok: false, error: 'Session telemetry disabled' });
    }
    const sid = String(url.searchParams.get('sessionId') || '').trim();
    if (!/^sess_[A-Za-z0-9-]{6,80}$/.test(sid)) {
      return this._json(res, 400, { ok: false, error: 'Bad sessionId' });
    }
    let snap;
    try {
      snap = await this.sessionProvider(sid);
    } catch {
      return this._json(res, 500, { ok: false, error: 'Snapshot failed' });
    }
    if (!snap) return this._json(res, 404, { ok: false, error: 'No snapshot' });
    return this._json(res, 200, { ok: true, ctx: snap.ctx || null, speed: snap.speed || null, compact: snap.compact || null, wsRoot: snap.wsRoot || null });
  }

  /* POST /transcript — outline headings/word counts for the turns the page is
   * already listing. Body (JSON, ≤64KB): { session, ids: [msgId,…] }.
   * A missing/locked/legacy DB answers 200 with `available:false` so the panel
   * falls back to prompt-only rows instead of surfacing an error card. */
  async _transcript(req, res) {
    if (!this.transcriptProvider) {
      return this._json(res, 403, { ok: false, error: 'Transcript index disabled' });
    }
    let body;
    try {
      body = JSON.parse(await this._readBody(req, 64 * 1024) || '{}');
    } catch (err) {
      return this._json(res, (err && err.statusCode) === 413 ? 413 : 400, { ok: false, error: 'Bad JSON body' });
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return this._json(res, 400, { ok: false, error: 'Bad JSON body' });
    }
    const sid = String(body.session || '').trim();
    if (!/^sess_[A-Za-z0-9-]{6,80}$/.test(sid)) {
      return this._json(res, 400, { ok: false, error: 'Bad session' });
    }
    if (!Array.isArray(body.ids) || body.ids.length > 600 ||
        body.ids.some((id) => typeof id !== 'string' && typeof id !== 'number')) {
      return this._json(res, 400, { ok: false, error: 'Bad ids' });
    }
    let out;
    try {
      out = await this.transcriptProvider(sid, body.ids);
    } catch {
      return this._json(res, 500, { ok: false, error: 'Index failed' });
    }
    if (!out || !out.ok) {
      return this._json(res, 200, { ok: true, session: sid, turns: [], available: false, reason: (out && out.reason) || 'unavailable' });
    }
    return this._json(res, 200, {
      ok: true,
      session: sid,
      turns: Array.isArray(out.turns) ? out.turns : [],
      available: true,
      missing: Number(out.missing) || 0,
      truncated: String(out.truncated || ''),
      stamp: String(out.stamp ?? ''),
      ms: Number(out.ms) || 0,
      cached: Boolean(out.cached),
    });
  }

  async _meta(req, res, url) {
    const raw = stripPathDecorations(url.searchParams.get('path') || '');
    const headBytes = parseInt(url.searchParams.get('max') || '', 10) || DEFAULT_HEAD_BYTES;
    const offset = parseInt(url.searchParams.get('offset') || '', 10) || 0;
    let slice;
    try {
      slice = await readHeadSlice(raw, offset, headBytes);
    } catch (err) {
      return this._json(res, err.statusCode || 400, { ok: false, error: err.message });
    }
    const ext = path.extname(slice.real).toLowerCase();
    const { kind, binary: isBinary } = slice;
    const payload = {
      ok: true,
      path: slice.real,
      name: path.basename(slice.real),
      ext,
      size: slice.st.size,
      mtimeMs: slice.st.mtimeMs,
      mime: lookupMime(slice.real, isBinary),
      binary: isBinary,
      kind,
    };
    if (!isBinary) {
      payload.text = slice.buffer.toString('utf8');
      payload.truncated = slice.truncated;
      payload.nextOffset = slice.nextOffset;
    }
    return this._json(res, 200, payload);
  }

  async _stream(req, res, url) {
    const raw = stripPathDecorations(url.searchParams.get('path') || '');
    let vetted;
    try {
      vetted = await vetFile(raw);
    } catch (err) {
      return this._json(res, err.statusCode || 400, { ok: false, error: err.message });
    }
    return await this._serveFile(req, res, vetted.real, vetted.st, { livePreview: false });
  }

  /* GET/HEAD /sandbox/<id>/<tok>/<rel…> — serve a file from a registered
   * jail. Auth rides the path (relative navigation drops query strings); the
   * jail containment happens on the REAL path so symlinks can't leave the
   * root. Self-gated: sits outside the main-token check, bad creds here are
   * an indistinguishable 404 (no existence leak). */
  async _sandbox(req, res, url, route) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return this._json(res, 405, { ok: false, error: 'Method not allowed' });
    }
    const parts = route.split('/').filter(Boolean); // ['sandbox', id, tok, ...rel]
    if (parts.length < 3) return this._json(res, 404, { ok: false, error: 'No such route' });
    const entry = this.sandboxes.get(parts[1]);
    if (!entry || !tokenEquals(entry.tok, parts[2])) {
      return this._json(res, 404, { ok: false, error: 'No such route' });
    }
    entry.at = Date.now();
    let rel = '';
    try {
      rel = parts.slice(3).map((s) => decodeURIComponent(s)).join('/');
    } catch {
      return this._json(res, 400, { ok: false, error: 'Bad path encoding' });
    }
    if (/\0/.test(rel)) return this._json(res, 400, { ok: false, error: 'Bad path' });
    const joined = path.resolve(entry.root, rel);
    let real;
    try {
      real = await fs.promises.realpath(joined);
    } catch {
      return this._json(res, 404, { ok: false, error: 'File not found' });
    }
    if (real !== entry.root && !real.startsWith(entry.root + path.sep)) {
      return this._json(res, 403, { ok: false, error: 'Outside sandbox root' });
    }
    let vetted;
    try {
      vetted = await vetFile(real);
    } catch (err) {
      return this._json(res, err.statusCode || 400, { ok: false, error: err.message });
    }
    return await this._serveFile(req, res, vetted.real, vetted.st, { livePreview: true });
  }

  /* Shared byte server: Range 206/416, HEAD, and the per-surface CSP split —
   * raw /stream navigation of executable files stays inert, while files
   * served into the live-preview jail get a `sandbox` CSP (opaque origin even
   * in a bare tab) instead of script-stripping. */
  async _serveFile(req, res, real, st, { livePreview }) {
    let opened;
    try {
      opened = await openVettedReadFile(real, st);
    } catch (err) {
      return this._json(res, err.statusCode || 400, { ok: false, error: err.message });
    }
    const { fh, fst } = opened;
    // Response close can precede listener registration while open/fstat is pending.
    if (res.destroyed || res.writableEnded) {
      await fh.close().catch(() => {});
      return;
    }
    const ext = path.extname(real).toLowerCase();
    const mime = lookupMime(real, true);
    const base = {
      'Content-Type': mime,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, max-age=0, must-revalidate',
      'Referrer-Policy': 'no-referrer',
      ...(res._zpCorsHeaders || { Vary: 'Origin' }),
      'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Range, Content-Length',
      'X-Content-Type-Options': 'nosniff',
    };
    const executableish = ext === '.html' || ext === '.htm' || ext === '.svg' || ext === '.xml';
    if (executableish) {
      // livePreview: scripts must run inside the sandboxed preview iframe, so
      // only the origin-stripping part of CSP applies; raw navigation keeps
      // the full inert treatment (no scripts at all)
      base['Content-Security-Policy'] = livePreview
        ? 'sandbox allow-scripts allow-forms allow-modals allow-popups'
        : "default-src 'none'; sandbox";
    }
    const range = parseRange(req.headers.range, fst.size);
    if (range && range.unsat) {
      await fh.close().catch(() => {});
      res.writeHead(416, { ...base, 'Content-Range': `bytes */${fst.size}`, 'Content-Length': 0 });
      return void res.end();
    }
    if (range) {
      res.writeHead(206, {
        ...base,
        'Content-Range': `bytes ${range.start}-${range.end}/${fst.size}`,
        'Content-Length': range.length,
      });
      if (req.method === 'HEAD') {
        await fh.close().catch(() => {});
        return void res.end();
      }
      return this._pipe(res, fh, { start: range.start, end: range.end });
    }
    res.writeHead(200, { ...base, 'Content-Length': fst.size });
    if (req.method === 'HEAD' || fst.size === 0) {
      await fh.close().catch(() => {});
      return void res.end();
    }
    return this._pipe(res, fh, {});
  }

  _pipe(res, fh, opts) {
    const rs = fh.createReadStream(opts);
    const cleanup = () => {
      if (!rs.destroyed) rs.destroy();
      fh.close().catch(() => {});
    };
    res.on('close', cleanup);
    rs.on('error', () => {
      cleanup();
      try { if (!res.headersSent) this._json(res, 500, { ok: false, error: 'Read error' }); else res.destroy(); } catch {}
    });
    rs.pipe(res);
  }

  async _viewer(req, res, url) {
    const raw = stripPathDecorations(url.searchParams.get('path') || '');
    const kindReq = String(url.searchParams.get('kind') || 'auto').toLowerCase();
    const lineStart = parseInt(url.searchParams.get('lineStart') || '', 10) || null;
    const lineEnd = parseInt(url.searchParams.get('lineEnd') || '', 10) || null;
    let vetted = null;
    if (raw) {
      try {
        vetted = await vetFile(raw);
      } catch (err) {
        return this._json(res, err.statusCode || 400, { ok: false, error: err.message });
      }
    }
    if (!vetted) return this._json(res, 400, { ok: false, error: 'Missing path' });
    const { real, st } = vetted;
    const ext = path.extname(real).toLowerCase();
    const kind = kindReq && kindReq !== 'auto' ? kindReq : detectKind(real, lookupMime(real, false));
    const theme = url.searchParams.get('theme') === 'light' ? 'light' : 'dark';
    // live HTML preview: jail the file's real parent dir and hand the page a
    // path-shaped URL (path-carried auth) so relative sibling assets resolve
    let sandboxUrl = null;
    if (kind === 'html') {
      try {
        const rootReal = await fs.promises.realpath(path.dirname(real));
        const mount = registerSandboxMount(this.sandboxes, rootReal);
        sandboxUrl = `${this.baseUrl}/sandbox/${mount.id}/${mount.tok}/${encodeURIComponent(path.basename(real))}`;
      } catch { sandboxUrl = null; }
    }
    const ctx = {
      version: OMNI_GATEWAY_VERSION,
      gateway: this.baseUrl,
      token: this.token,
      path: real,
      name: path.basename(real),
      ext,
      size: st.size,
      mtimeMs: st.mtimeMs,
      mime: lookupMime(real, false),
      kind,
      lineStart,
      lineEnd,
      theme,
      lang: 'zh-CN',
      sandboxUrl,
      metaUrl: `${this.baseUrl}/meta?token=${encodeURIComponent(this.token)}&path=${encodeURIComponent(real)}`,
      streamUrl: `${this.baseUrl}/stream?token=${encodeURIComponent(this.token)}&path=${encodeURIComponent(real)}`,
    };
    let html;
    try {
      if (typeof this.renderWorkbench === 'function') {
        html = await Promise.resolve(this.renderWorkbench(ctx));
      } else {
        if (!this._wbPromise) {
          // pathToFileURL, not the bare path: a Windows absolute path (`C:\…`)
          // is read as a URL SCHEME by the ESM resolver and throws
          // ERR_UNSUPPORTED_ESM_URL_SCHEME, which silently fell back to the
          // stub page on every Windows install
          this._wbPromise = import(pathToFileURL(path.join(APP_DIR, 'omni-workbench.mjs')).href).catch(() => null);
        }
        const wb = await this._wbPromise;
        html = wb && typeof wb.renderWorkbenchHtml === 'function' ? wb.renderWorkbenchHtml(ctx) : null;
      }
    } catch {
      html = null;
    }
    if (!html) {
      html = FALLBACK_PAGE(ctx.name, `${ctx.kind} · ${ctx.path}`);
    }
    const body = Buffer.from(String(html), 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      // the page is fully inline: one script, one style, same-origin fetches
      // to the gateway only — no remote code paths
      'Content-Security-Policy':
        "default-src 'self'; script-src 'unsafe-inline' 'self'; style-src 'unsafe-inline' 'self'; " +
        "img-src 'self' data: blob:; media-src 'self' data: blob:; font-src 'self' data: blob:; " +
        "connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'",
    });
    if (req.method === 'HEAD') return void res.end();
    res.end(body);
  }

  async _contextPage(req, res, url) {
    const rawSid = String(url.searchParams.get('sessionId') || '').trim();
    if (rawSid && !/^sess_[A-Za-z0-9-]{6,80}$/.test(rawSid)) {
      return this._json(res, 400, { ok: false, error: 'Bad sessionId' });
    }
    const theme = url.searchParams.get('theme') === 'light' ? 'light' : 'dark';
    const ctx = {
      version: OMNI_GATEWAY_VERSION,
      gateway: this.baseUrl,
      token: this.token,
      sessionId: rawSid,
      theme,
    };
    let html;
    try {
      if (typeof this.renderContextPage === 'function') {
        html = await Promise.resolve(this.renderContextPage(ctx));
      } else {
        if (!this._ctxPromise) {
          this._ctxPromise = import(pathToFileURL(path.join(APP_DIR, 'context-page.mjs')).href).catch(() => null);
        }
        const cp = await this._ctxPromise;
        html = cp && typeof cp.renderContextPageHtml === 'function' ? cp.renderContextPageHtml(ctx) : null;
      }
    } catch {
      html = null;
    }
    if (!html) {
      html = FALLBACK_PAGE('context inspector', rawSid || 'no session');
    }
    const body = Buffer.from(String(html), 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'unsafe-inline' 'self'; style-src 'unsafe-inline' 'self'; " +
        "img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'",
    });
    if (req.method === 'HEAD') return void res.end();
    res.end(body);
  }

  async _ctxApi(req, res, url, action) {
    if (!this.contextProvider) {
      return this._json(res, 403, { ok: false, error: 'Context inspector disabled' });
    }
    const sid = String(url.searchParams.get('sessionId') || '').trim();
    if (!/^sess_[A-Za-z0-9-]{6,80}$/.test(sid)) {
      return this._json(res, 400, { ok: false, error: 'Bad sessionId' });
    }
    const opts = {};
    for (const [k, v] of url.searchParams.entries()) {
      if (k === 'sessionId' || k === 'token') continue;
      opts[k] = v;
    }
    let out;
    try {
      out = await this.contextProvider(action, sid, opts);
    } catch {
      return this._json(res, 500, { ok: false, error: 'Context query failed' });
    }
    if (!out) return this._json(res, 404, { ok: false, error: 'No context ledger' });
    return this._json(res, 200, out);
  }
}
