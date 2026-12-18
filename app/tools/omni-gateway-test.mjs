#!/usr/bin/env node
// omni-gateway-test.mjs — standalone Omni gateway test (no app required).
// Spins up the gateway against a scratch fixture tree and asserts the HTTP
// contract: token auth, host pinning, Range streaming, text slicing with
// UTF-8 tail handling, binary sniffing, sensitive-path blocking, and the
// workbench page shape. Usage: node tools/omni-gateway-test.mjs [--keep]
import { OmniGateway, discoverOpenWithApps, clearOpenWithCache, openVettedReadFile, stripPathDecorations } from '../omni.mjs';
import { renderWorkbenchHtml } from '../omni-workbench.mjs';
import { resetMtRecovery, setTranslateClock, cacheClear, resetTranslateSticky } from '../translate.mjs';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, renameSync, symlinkSync, chmodSync, realpathSync, statSync, readFileSync } from 'node:fs';
import http from 'node:http';
import fs from 'node:fs';
import { once } from 'node:events';
import { Writable } from 'node:stream';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rmRf } from './find-chrome.mjs';

const keep = process.argv.includes('--keep');
const APP_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
// GH Windows runners point %TEMP% at the 8.3 short-name profile directory
// (…\RUNNER~1\…): that '~' segment never survives the gateway's promises
// realpath (libuv expands it to the real long name), so every spelling
// compared against spawn args must be planted where input == expansion.
// Windows fixtures therefore live under USERPROFILE; other hosts keep
// tmpdir() (macOS's /var → /private/var symlink is expanded identically by
// both realpath implementations, so no divergence there).
const root = mkdtempSync(join(
  process.platform === 'win32' ? (process.env.USERPROFILE || tmpdir()) : tmpdir(),
  'zprism-omni-test-',
));

let pass = 0;
let fail = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log(`  PASS ${label}`); }
  else { fail++; console.log(`  FAIL ${label}${extra !== undefined ? ' :: ' + JSON.stringify(extra) : ''}`); }
}

/* ---- fixtures ------------------------------------------------------------ */
const bytes = (s) => Buffer.from(s, 'utf8');
const lorem = Array.from({ length: 200 }, (_, i) => `line ${i + 1}: the quick brown fox 越过懒狗 ${i}`).join('\n');
writeFileSync(join(root, 'plain.txt'), bytes(lorem));
// CJK tail so a 256-boundary slice can land inside a multibyte sequence
writeFileSync(join(root, 'cjk.txt'), bytes('a'.repeat(300) + '中文'.repeat(50)));
writeFileSync(join(root, 'data.csv'), bytes('id,name,note\n1,"comma, name","line1\nline2"\n2,"quote""d",x\n'));
writeFileSync(join(root, 'events.jsonl'), bytes('{"ts":1,"level":"info","msg":"hi"}\n{"ts":2,"level":"warn","msg":"ho","extra":true}\nnot json at all\n'));
writeFileSync(join(root, 'tiny.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1]));
writeFileSync(join(root, 'nul.dat'), Buffer.from([0x61, 0x00, 0x62, 0x63]));
writeFileSync(join(root, 'page.html'), bytes('<h1>hi</h1><script>alert(1)</script>'));
const stats = writeFileSync(join(root, 'range.bin'), Buffer.alloc(1000, 7));
mkdirSync(join(root, '.ssh'));
writeFileSync(join(root, '.ssh', 'id_rsa'), 'PRIVATE KEY-');
mkdirSync(join(root, 'dir.d'));

/* ---- boot ---------------------------------------------------------------- */
const gw = new OmniGateway({ workbenchRenderer: renderWorkbenchHtml });
const info = await gw.start();
const base = info.baseUrl;
const tok = info.token;
const g = (p) => `${base}${p}${p.includes('?') ? '&' : '?'}token=${tok}`;
console.log(`gateway up at ${base} (fixtures: ${root})`);

async function hit(url, { method = 'GET', headers = {} } = {}) {
  const res = await fetch(url.startsWith('/') ? base + url : url, { method, headers, redirect: 'manual' });
  const body = Buffer.from(await res.arrayBuffer());
  return { res, body };
}

/* raw request with a non-normalized path — fetch() collapses %2e dot
 * segments client-side, hiding server-side decoding from view */
function rawHit(path, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve) => {
    const rq = http.request({ host: '127.0.0.1', port: info.port, path, method, headers }, (rs) => {
      const chunks = [];
      rs.on('data', (c) => chunks.push(c));
      rs.on('end', () => resolve({ status: rs.statusCode, body: Buffer.concat(chunks), res: rs }));
    });
    rq.on('error', () => resolve({ status: 0, body: Buffer.alloc(0), res: null }));
    rq.end();
  });
}

// Keep native handles so close-call counts cannot masquerade as released OS fds.
async function withOpenProbe(real, run, { beforeOpen, onOpen } = {}) {
  const nativeOpen = fs.promises.open;
  const probe = { attempts: [], handles: [] };
  fs.promises.open = async (p, flags, ...args) => {
    if (p !== real) return nativeOpen(p, flags, ...args);
    probe.attempts.push(flags);
    if (beforeOpen) await beforeOpen();
    const fh = await nativeOpen(p, flags, ...args);
    const rec = { fh, fd: fh.fd, stats: 0, reads: 0, bytes: 0, streams: [], closes: [] };
    // FileHandle emits close before native closure settles; the event alone is not an OS-fd barrier.
    rec.closed = once(fh, 'close').then(() => Promise.all(rec.closes));
    probe.handles.push(rec);
    const nativeClose = fh.close.bind(fh);
    fh.close = (...a) => {
      const closing = nativeClose(...a);
      rec.closes.push(closing);
      return closing;
    };
    const nativeStat = fh.stat.bind(fh);
    const nativeRead = fh.read.bind(fh);
    const nativeStream = fh.createReadStream.bind(fh);
    fh.stat = (...a) => { rec.stats++; return nativeStat(...a); };
    fh.read = async (...a) => {
      rec.reads++;
      const result = await nativeRead(...a);
      rec.bytes += result.bytesRead;
      return result;
    };
    fh.createReadStream = (...a) => {
      const stream = nativeStream(...a);
      rec.streams.push(stream);
      return stream;
    };
    if (onOpen) await onOpen(rec);
    return fh;
  };
  try {
    return await run(probe);
  } finally {
    fs.promises.open = nativeOpen;
    // Cleanup is AFTER assertions, including on Red/Break runs with leaked fds.
    for (const rec of probe.handles) {
      for (const stream of rec.streams) stream.destroy();
      await rec.fh.close().catch(() => {});
    }
  }
}

function fdReleased(rec) {
  if (!rec || rec.fh.fd !== -1) return false;
  try { fs.fstatSync(rec.fd); return false; } catch (e) { return e.code === 'EBADF'; }
}

// Deadlines only fail a stalled gate/event; they never manufacture test state.
async function bounded(promise) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('file lifecycle gate stalled')), 5000);
    })]);
  } finally { clearTimeout(timer); }
}

/* ---- auth & surface ------------------------------------------------------ */
{
  console.log('auth & surface:');
  let r = await hit('/health');
  ok(r.res.status === 401, 'no token → 401', r.res.status);
  r = await hit(`/health?token=${'0'.repeat(64)}`);
  ok(r.res.status === 401, 'wrong token → 401', r.res.status);
  r = await hit('/health?token=' + tok);
  ok(r.res.status === 200 && JSON.parse(r.body).ok === true, 'query token → ok');
  r = await hit('/health', { headers: { 'x-zprism-token': tok } });
  ok(r.res.status === 200, 'header token → ok');
  r = await hit('/health?token=' + tok, { method: 'POST' });
  ok(r.res.status === 405, 'POST → 405', r.res.status);
  const badHost = await rawHit('/health?token=' + tok, { headers: { Host: 'evil.example:1' } });
  ok(badHost.status === 403, 'tampered Host header → 403', badHost.status);
  const localhostHost = await rawHit('/health?token=' + tok, { headers: { Host: `localhost:${info.port}` } });
  ok(localhostHost.status === 403, 'localhost Host header rejected (127.0.0.1 pinned) → 403', localhostHost.status);
  r = await hit('/health?token=' + tok, { headers: { Origin: 'https://evil.example' } });
  ok(r.res.status === 403 && !r.res.headers.get('access-control-allow-origin'), 'evil Origin → 403 with no ACAO', r.res.status);
  r = await hit('/open-with', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
  ok(r.res.status === 403 && !r.res.headers.get('access-control-allow-origin'), 'evil Origin preflight OPTIONS → 403', r.res.status);
  r = await hit('/open-with', { method: 'OPTIONS', headers: { Origin: 'null' } });
  ok(r.res.status === 204 && r.res.headers.get('access-control-allow-origin') === 'null', 'file:// / sandbox Origin:null preflight → 204 + ACAO:null', r.res.status);
  r = await hit('/health', { headers: { 'x-zprism-token': tok, Origin: 'null' } });
  ok(r.res.status === 200 && r.res.headers.get('access-control-allow-origin') === 'null', 'Origin:null allowed with explicit ACAO:null (never *)', r.res.headers.get('access-control-allow-origin'));
  r = await hit('/health', { headers: { 'x-zprism-token': tok, Origin: base } });
  ok(r.res.status === 200 && r.res.headers.get('access-control-allow-origin') === base, 'same gateway Origin allowed with explicit ACAO', r.res.headers.get('access-control-allow-origin'));
  r = await hit('/health', { headers: { 'x-zprism-token': tok, Origin: 'http://127.0.0.1:54321' } });
  ok(r.res.status === 200 && r.res.headers.get('access-control-allow-origin') === 'http://127.0.0.1:54321', 'loopback 127.0.0.1 Origin allowed with explicit ACAO (never *)', r.res.headers.get('access-control-allow-origin'));
  r = await hit('/health', { headers: { 'x-zprism-token': tok, Origin: 'http://localhost:3000' } });
  ok(r.res.status === 403 && !r.res.headers.get('access-control-allow-origin'), 'localhost Origin rejected → 403', r.res.status);
  r = await hit('/health', { headers: { 'x-zprism-token': tok, Origin: 'https://127.0.0.1:443' } });
  ok(r.res.status === 403 && !r.res.headers.get('access-control-allow-origin'), 'HTTPS Origin rejected → 403', r.res.status);
  r = await hit('/health', { headers: { 'x-zprism-token': tok } });
  ok(r.res.status === 200 && r.res.headers.get('access-control-allow-origin') === null, 'absent Origin omits ACAO header (never *)', r.res.headers.get('access-control-allow-origin'));
  r = await hit('/nope?token=' + tok);
  ok(r.res.status === 404, 'unknown route → 404', r.res.status);
}

/* ---- daemon build claim on /health (C2 evidence chain) -------------------- */
{
  console.log('health build claim:');
  /* the settings capability check reads these fields, and it must be able to tell
   * "the daemon told me" from "the daemon told me nothing" — an absent claim stays
   * null rather than being filled with a version the gateway cannot know */
  const plain = JSON.parse((await hit('/health?token=' + tok)).body);
  ok(plain.ok === true && 'build' in plain && plain.build === null,
    'a gateway without a daemon build reports build:null instead of inventing one', plain);
  const gwBuild = new OmniGateway({
    build: { prism: '0.21.0', boot: 'a'.repeat(16), sandbox: '0.21.0', sandboxBoot: 'b'.repeat(16) },
  });
  const bi = await gwBuild.start();
  try {
    const rb = await fetch(`${bi.baseUrl}/health?token=${bi.token}`);
    const jb = await rb.json();
    ok(rb.status === 200 && jb.build && jb.build.boot === 'a'.repeat(16) &&
      jb.build.sandboxBoot === 'b'.repeat(16) && jb.build.prism === '0.21.0',
      '/health serializes the daemon build claim verbatim (boot + sandbox hashes)', jb.build);
    ok(/^\d+\.\d+\.\d+$/.test(String(jb.version)) && jb.version !== jb.build.prism,
      'gateway protocol version stays separate from the payload build it carries', jb);
  } finally {
    await gwBuild.stop();
  }
  /* a malformed option must not leak a path or an object reference to the page */
  const gwBad = new OmniGateway({ build: '/Users/tester/Codehub/zcode-prism/app/daemon.mjs' });
  const bdi = await gwBad.start();
  try {
    const rbad = await fetch(`${bdi.baseUrl}/health?token=${bdi.token}`);
    const jbad = await rbad.json();
    ok(jbad.ok === true && jbad.build === null && JSON.stringify(jbad).indexOf('/Users') === -1,
      'a non-object build option is dropped (no host path crosses the wire)', jbad);
  } finally {
    await gwBad.stop();
  }
}

/* ---- path vetting ---------------------------------------------------------- */
{
  console.log('path vetting:');
  let r = await hit(g(`/meta?path=${encodeURIComponent(join(root, '.ssh', 'id_rsa'))}`));
  ok(r.res.status === 403, 'sensitive dir → 403', r.res.status);
  writeFileSync(join(root, '.env.local'), 'API_KEY=secret\n');
  writeFileSync(join(root, '.env.production'), 'API_KEY=prod\n');
  writeFileSync(join(root, '.zsh_history'), 'export SECRET=1\n');
  mkdirSync(join(root, '.zcode', 'v2'), { recursive: true });
  writeFileSync(join(root, '.zcode', 'v2', 'config.json'), '{"apiKey":"k"}');
  mkdirSync(join(root, '.docker'), { recursive: true });
  writeFileSync(join(root, '.docker', 'config.json'), '{}');
  for (const sensRel of ['.env.local', '.env.production', '.zsh_history', join('.zcode', 'v2', 'config.json'), join('.docker', 'config.json')]) {
    const rm = await hit(g(`/meta?path=${encodeURIComponent(join(root, sensRel))}`));
    const rs = await hit(g(`/stream?path=${encodeURIComponent(join(root, sensRel))}`));
    ok(rm.res.status === 403 && rs.res.status === 403, `sensitive path blocked on /meta & /stream (${sensRel})`, { meta: rm.res.status, stream: rs.res.status });
  }
  r = await hit(g(`/meta?path=${encodeURIComponent(join(root, 'missing.txt'))}`));
  ok(r.res.status === 404, 'missing → 404', r.res.status);
  r = await hit(g(`/meta?path=${encodeURIComponent(join(root, 'dir.d'))}`));
  ok(r.res.status === 400, 'directory → 400', r.res.status);
  r = await hit(g(`/meta?path=${encodeURIComponent('file://' + join(root, 'plain.txt'))}`));
  ok(r.res.status === 200 && JSON.parse(r.body).name === 'plain.txt', 'file:// scheme decoded');
  r = await hit(g(`/meta?path=${encodeURIComponent('@' + join(root, 'plain.txt'))}`));
  ok(r.res.status === 200, '@ mention prefix stripped');
  /* The decoration stripper used to treat only "/" as an absolute start, so a
   * pasted `@C:\\Users\\me\\a.ts` (the Windows mention form) kept its "@" and
   * /meta answered 404. Pin the Windows spelling explicitly — on POSIX the
   * drive-letter branch is inert, so this asserts the same rule everywhere. */
  {
    const drivePath = process.platform === 'win32'
      ? join(root, 'plain.txt')
      : 'C:\\Users\\nobody\\a.txt';
    const stripped = stripPathDecorations('@' + drivePath);
    ok(stripped === drivePath, 'a drive-letter path behind @ loses the prefix (Windows mention form)', stripped);
    const posixKept = stripPathDecorations('@not-a-path');
    ok(posixKept === '@not-a-path', 'a non-path @ mention is left alone', posixKept);
  }
  r = await hit(g(`/meta?path=${encodeURIComponent('"' + join(root, 'plain.txt') + '"')}`));
  ok(r.res.status === 200, 'surrounding quotes stripped');
  r = await hit(g(`/meta?path=${encodeURIComponent('\\\\server\\share\\x.txt')}`));
  ok(r.res.status === 403, 'UNC → 403', r.res.status);
  r = await hit(g(`/meta?path=${encodeURIComponent(join(root, '.ssh', '..'))}`));
  ok(r.res.status !== 200, 'dot-dot path not served as file');
  r = await hit(g(`/meta?path=${encodeURIComponent('~/definitely-not-here-xyz')}`));
  ok(r.res.status === 404, '~ expanded to homedir (404, not malformed)', r.res.status);

  // TOCTOU race guard: openVettedReadFile rejects symlink swaps (O_NOFOLLOW) and inode swaps (dev:ino)
  const raceFile = join(root, 'race-target.txt');
  const raceRepl = join(root, 'race-replacement.txt');
  writeFileSync(raceFile, 'safe-v1');
  const raceSt = statSync(raceFile);
  writeFileSync(raceRepl, 'swapped-v2');
  // renameSync while raceFile still exists guarantees a distinct inode on Linux ext4/tmpfs as well as APFS
  renameSync(raceRepl, raceFile);
  let inoErr = null;
  let inoRes = null;
  try { inoRes = await openVettedReadFile(raceFile, raceSt); } catch (e) { inoErr = e; }
  await inoRes?.fh?.close().catch(() => {});
  ok(inoErr && inoErr.statusCode === 403, 'openVettedReadFile rejects dev:ino swap → 403', inoErr?.message);
  rmSync(raceFile);
  symlinkSync(join(root, 'plain.txt'), raceFile);
  let symErr = null;
  let symRes = null;
  try { symRes = await openVettedReadFile(raceFile, raceSt); } catch (e) { symErr = e; }
  await symRes?.fh?.close().catch(() => {});
  ok(symErr && symErr.statusCode === 403, 'openVettedReadFile rejects post-vet symlink swap (O_NOFOLLOW) → 403', symErr?.message);
  rmSync(raceFile);
}

/* ---- meta & text slicing ---------------------------------------------------- */
{
  console.log('meta & slices:');
  let r = await hit(g(`/meta?path=${encodeURIComponent(join(root, 'plain.txt'))}`));
  let m = JSON.parse(r.body);
  ok(r.res.status === 200 && m.kind === 'text' && m.binary === false, 'text meta shape', { kind: m.kind, binary: m.binary });
  ok(m.text.startsWith('line 1:') && m.text.includes('越过懒狗 199'), 'full text slice');
  ok(m.truncated === false && m.nextOffset === null, 'no truncation for small file');
  r = await hit(g(`/meta?path=${encodeURIComponent(join(root, 'plain.txt'))}&max=200&offset=100`));
  m = JSON.parse(r.body);
  ok(!m.text.includes('\uFFFD') && Buffer.byteLength(m.text, 'utf8') <= 200, 'offset slice clean (≤200B, no FFFD)', m.text.slice(0, 12));
  ok(m.truncated === true && m.nextOffset === 100 + Buffer.byteLength(m.text, 'utf8'), 'truncation bookkeeping', { truncated: m.truncated, nextOffset: m.nextOffset });
  r = await hit(g(`/meta?path=${encodeURIComponent(join(root, 'cjk.txt'))}&max=301`));
  m = JSON.parse(r.body);
  ok(!m.text.endsWith('\uFFFD'), 'broken UTF-8 tail trimmed', JSON.stringify(m.text.slice(-8)));
  r = await hit(g(`/meta?path=${encodeURIComponent(join(root, 'tiny.png'))}`));
  m = JSON.parse(r.body);
  ok(m.binary === true && m.text === undefined && m.kind === 'image', 'PNG metadata stays binary without source text', { binary: m.binary, kind: m.kind });
  r = await hit(g(`/meta?path=${encodeURIComponent(join(root, 'nul.dat'))}`));
  m = JSON.parse(r.body);
  ok(m.binary === true, 'NUL byte → binary');
  r = await hit(g(`/meta?path=${encodeURIComponent(join(root, 'data.csv'))}`));
  m = JSON.parse(r.body);
  ok(m.kind === 'table' && m.text.includes('"comma, name"'), 'csv meta');
  r = await hit(g(`/meta?path=${encodeURIComponent(join(root, 'page.html'))}`));
  m = JSON.parse(r.body);
  ok(m.kind === 'html' && m.text.includes('<script>'), 'html meta keeps source text');
}

/* ---- metadata I/O budget & unchanged vetting -------------------------------- */
{
  console.log('metadata I/O budget & guards:');
  const realRoot = realpathSync.native(root);
  const mediaKinds = {
    video: ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'ogv'],
    audio: ['mp3', 'wav', 'ogg', 'opus', 'm4a', 'aac', 'flac'],
    image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'avif', 'bmp'],
    pdf: ['pdf'], font: ['ttf', 'otf', 'woff', 'woff2'],
  };
  // Deliberately textual bytes: forced-binary metadata must not depend on NULs.
  const content = Buffer.alloc(4096, 65);
  const meta = (p, query = '') => hit(g(`/meta?path=${encodeURIComponent(p)}${query}`));
  const binaryKeys = 'binary,ext,kind,mime,mtimeMs,name,ok,path,size';
  for (const [kind, exts] of Object.entries(mediaKinds)) {
    for (const ext of exts) {
      const real = join(realRoot, 'budget.' + ext);
      writeFileSync(real, content);
      await withOpenProbe(real, async (probe) => {
        const r = await meta(real, '&max=2097152&offset=17');
        const m = JSON.parse(r.body);
        const rec = probe.handles[0];
        ok(r.res.status === 200 && m.kind === kind && m.binary === true &&
          m.path === real && m.size === content.length && m.mtimeMs === statSync(real).mtimeMs &&
          Object.keys(m).sort().join(',') === binaryKeys, `media .${ext} retains metadata shape`, m);
        ok(probe.attempts.length === 1 && rec?.stats === 1 && fdReleased(rec) &&
          (probe.attempts[0] & (fs.constants.O_NOFOLLOW || 0)) === (fs.constants.O_NOFOLLOW || 0),
          `media .${ext} still opens, fstats and closes the vetted file`);
        ok(rec?.reads === 0 && rec?.bytes === 0, `media .${ext} reads 0B`, { reads: rec?.reads, bytes: rec?.bytes });
      });
    }
  }

  const svg = join(realRoot, 'budget.svg');
  const unknown = join(realRoot, 'budget.unknown');
  writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg"><text>hello</text></svg>');
  writeFileSync(unknown, 'unknown extension still has text');
  const largeText = join(realRoot, 'budget.txt');
  writeFileSync(largeText, Buffer.alloc(2 * 1024 * 1024 + 37, 65));
  const upper = join(realRoot, 'budget-upper.MP4');
  writeFileSync(upper, content);
  const mediaAlias = join(realRoot, 'media-alias.txt');
  const textAlias = join(realRoot, 'text-alias.mp4');
  const svgAlias = join(realRoot, 'svg-alias.png');
  symlinkSync(join(realRoot, 'budget.mp4'), mediaAlias);
  symlinkSync(unknown, textAlias);
  symlinkSync(svg, svgAlias);
  for (const [p, binary, kind] of [
    [join(realRoot, 'plain.txt'), false, 'text'], [svg, false, 'svg'],
    [unknown, false, 'binary'], [join(realRoot, 'nul.dat'), true, 'binary'],
    [mediaAlias, true, 'video'], [textAlias, false, 'binary'],
    [svgAlias, false, 'svg'], [upper, true, 'video'], [largeText, false, 'text'],
  ]) {
    const real = realpathSync.native(p);
    await withOpenProbe(real, async (probe) => {
      const r = await meta(p, '&max=9999999');
      const m = JSON.parse(r.body);
      const rec = probe.handles[0];
      const forced = kind === 'video';
      const want = Math.min(statSync(real).size, 2 * 1024 * 1024);
      ok(r.res.status === 200 && m.path === real && m.binary === binary && m.kind === kind &&
        (binary ? !('text' in m) : m.text === readFileSync(real).subarray(0, want).toString('utf8')) &&
        rec?.reads === (forced ? 0 : 1) && rec?.bytes === (forced ? 0 : want) && fdReleased(rec),
        `vetted realpath controls read budget (${p.slice(realRoot.length + 1)})`,
        { kind: m.kind, binary: m.binary, reads: rec?.reads, bytes: rec?.bytes });
      if (p === largeText) ok(m.truncated === true && m.nextOffset === want, 'text read cap remains 2MiB');
    });
  }

  const guarded = join(realRoot, 'guarded.mp4');
  const secret = join(realRoot, '.ssh', 'hidden.mp4');
  writeFileSync(secret, content);
  symlinkSync(secret, guarded);
  mkdirSync(join(realRoot, 'directory.mp4'));
  writeFileSync(join(realRoot, '.env.mp4'), content);
  for (const [p, status] of [
    [guarded, 403], [secret, 403], [join(realRoot, '.env.mp4'), 403],
    [join(realRoot, 'missing.mp4'), 404], [join(realRoot, 'directory.mp4'), 400],
    ['\\\\server\\share\\movie.mp4', 403], [join(realRoot, 'nul\0.mp4'), 403], ['', 400],
  ]) {
    const r = await meta(p);
    ok(r.res.status === status, `media vetting still rejects ${JSON.stringify(p.slice(realRoot.length + 1) || p)}`, r.res.status);
  }

  // Swap precisely between vetFile's stat and native open, never on a timer.
  for (const mutation of ['inode', 'symlink', 'directory', 'denied', 'grow']) {
    const real = join(realRoot, `race-${mutation}.mp4`);
    writeFileSync(real, 'old');
    const replacement = real + '.replacement';
    writeFileSync(replacement, 'replacement');
    await withOpenProbe(real, async (probe) => {
      const r = await meta(real);
      const m = JSON.parse(r.body);
      const expected = mutation === 'grow' ? 200 : mutation === 'inode' || mutation === 'symlink' ? 403 : 400;
      ok(probe.attempts.length === 1 && r.res.status === expected &&
        (mutation !== 'grow' || m.size === content.length + 3),
        `media ${mutation} during open preserves guard/fstat size`, { status: r.res.status, size: m.size });
      ok(probe.handles.every((rec) => rec.reads === 0 && fdReleased(rec)),
        `media ${mutation} releases any opened fd without reading`);
    }, { beforeOpen: () => {
      if (mutation === 'inode') renameSync(replacement, real);
      if (mutation === 'symlink') { rmSync(real); symlinkSync(secret, real); }
      if (mutation === 'directory') { rmSync(real); mkdirSync(real); }
      if (mutation === 'denied') throw Object.assign(new Error('fixture denied'), { code: 'EACCES' });
      if (mutation === 'grow') writeFileSync(real, Buffer.alloc(content.length + 3, 65));
    } });
  }
}

/* ---- streaming --------------------------------------------------------------- */
{
  console.log('streaming:');
  let r = await hit(g(`/stream?path=${encodeURIComponent(join(root, 'range.bin'))}`));
  ok(r.res.status === 200 && r.body.length === 1000 && r.res.headers.get('accept-ranges') === 'bytes', 'full stream 200 + Accept-Ranges');
  r = await hit(g(`/stream?path=${encodeURIComponent(join(root, 'range.bin'))}`), { headers: { Range: 'bytes=0-99' } });
  ok(r.res.status === 206 && r.body.length === 100 && r.res.headers.get('content-range') === 'bytes 0-99/1000', 'range 0-99 → 206');
  r = await hit(g(`/stream?path=${encodeURIComponent(join(root, 'range.bin'))}`), { headers: { Range: 'bytes=-5' } });
  ok(r.res.status === 206 && r.body.length === 5 && r.res.headers.get('content-range') === 'bytes 995-999/1000', 'suffix range -5');
  r = await hit(g(`/stream?path=${encodeURIComponent(join(root, 'range.bin'))}`), { headers: { Range: 'bytes=500-' } });
  ok(r.res.status === 206 && r.body.length === 500, 'open-ended range 500-');
  r = await hit(g(`/stream?path=${encodeURIComponent(join(root, 'range.bin'))}`), { headers: { Range: 'bytes=999999-' } });
  ok(r.res.status === 416 && r.res.headers.get('content-range') === 'bytes */1000', 'out-of-range → 416');
  r = await hit(g(`/stream?path=${encodeURIComponent(join(root, 'range.bin'))}`), { headers: { Range: 'not-bytes' } });
  ok(r.res.status === 200, 'garbage range header → 200 full');
  r = await hit(g(`/stream?path=${encodeURIComponent(join(root, 'page.html'))}`));
  const csp = r.res.headers.get('content-security-policy') || '';
  ok(csp.includes('sandbox'), 'raw html stream carries inert CSP', csp);
  r = await hit(g(`/stream?path=${encodeURIComponent(join(root, '.ssh', 'id_rsa'))}`));
  ok(r.res.status === 403, 'stream blocked for sensitive path', r.res.status);
}

/* ---- stream fd ownership across open/response races -------------------------- */
{
  console.log('stream fd ownership:');
  const realRoot = realpathSync.native(root);
  const large = join(realRoot, 'lifecycle.bin');
  const empty = join(realRoot, 'empty.bin');
  writeFileSync(large, Buffer.alloc(256 * 1024, 7));
  writeFileSync(empty, '');
  const viewer = await hit(g(`/viewer?path=${encodeURIComponent(join(root, 'page.html'))}`));
  const sandboxUrl = /"sandboxUrl":"([^"]+)\/page\.html"/.exec(viewer.body.toString('utf8'))?.[1];
  ok(Boolean(sandboxUrl), 'fd lifecycle fixture has a real sandbox mount');
  const urls = (real) => [g(`/stream?path=${encodeURIComponent(real)}`), sandboxUrl + '/' + real.slice(realRoot.length + 1)];

  // All successful branches must release the real fd, including no-body exits.
  for (const [real, method, range, status, length] of [
    [large, 'GET', null, 200, 256 * 1024], [large, 'GET', 'bytes=4-19', 206, 16],
    [large, 'HEAD', null, 200, 256 * 1024], [large, 'HEAD', 'bytes=4-19', 206, 16],
    [large, 'GET', 'bytes=999999-', 416, 0], [empty, 'GET', null, 200, 0],
    [empty, 'HEAD', null, 200, 0], [empty, 'GET', 'bytes=0-', 416, 0],
  ]) {
    for (const url of urls(real)) await withOpenProbe(real, async (probe) => {
      const r = await hit(url, { method, headers: range ? { Range: range } : {} });
      const rec = probe.handles[0];
      if (rec) await bounded(rec.closed);
      ok(r.res.status === status && Number(r.res.headers.get('content-length')) === length &&
        r.body.length === (method === 'HEAD' ? 0 : length) && r.body.every((v) => v === 7) &&
        probe.handles.length === 1 && fdReleased(rec),
        `${new URL(url).pathname} ${method} ${range || 'full'} keeps bytes/headers and releases fd`, r.res.status);
    });
  }

  for (const range of [null, 'bytes=1-200000']) {
    for (const url of urls(large)) {
      const ready = Promise.withResolvers();
      const release = Promise.withResolvers();
      const finished = Promise.withResolvers();
      const originalServe = gw._serveFile;
      let serverRes;
      let client;
      gw._serveFile = async function (req, res, ...args) {
        serverRes = res;
        try { return await originalServe.call(this, req, res, ...args); }
        finally { finished.resolve(); }
      };
      try {
        await withOpenProbe(large, async (probe) => {
          client = http.get(url, { headers: range ? { Range: range } : {} });
          client.on('error', () => {}); // deliberate client abort below
          const rec = await bounded(ready.promise);
          ok(serverRes && !serverRes.destroyed && !serverRes.writableEnded && rec.fh.fd >= 0,
            'response and native fd are live while open is gated');
          const closed = once(serverRes, 'close');
          client.destroy();
          await bounded(closed);
          ok(serverRes.destroyed && rec.stats === 0, 'response close is observed before open/fstat resumes');
          release.resolve();
          await bounded(finished.promise);
          ok(probe.handles.length === 1 && fdReleased(rec) && rec.streams.every((s) => s.destroyed),
            `${new URL(url).pathname} ${range || 'full'} abort during open releases fd/source`,
            { fd: rec.fh.fd, streams: rec.streams.map((s) => ({ destroyed: s.destroyed, closed: s.closed })) });
        }, { onOpen: async (rec) => { ready.resolve(rec); await release.promise; } });
      } finally {
        release.resolve();
        client?.destroy();
        gw._serveFile = originalServe;
      }
    }
  }

  // A socketless response isolates writableEnded=true from destroyed=false.
  const endedRes = new http.ServerResponse({ method: 'GET' });
  const endedReady = Promise.withResolvers();
  const endedRelease = Promise.withResolvers();
  await withOpenProbe(large, async (probe) => {
    const res = endedRes;
    let error;
    try {
      const serving = gw._serveFile({ method: 'GET', headers: {} }, res, large, statSync(large), { livePreview: false })
        .catch((e) => { error = e; });
      await bounded(endedReady.promise);
      res.end();
      ok(res.writableEnded && !res.destroyed, 'ended-only response state manufactured while open is gated');
      endedRelease.resolve();
      await bounded(serving);
      ok(!error && fdReleased(probe.handles[0]) && probe.handles[0].streams.every((s) => s.destroyed),
        'ended response releases fd without writing headers or creating a live source', { error: error?.code, fd: probe.handles[0]?.fh.fd });
    } finally { endedRelease.resolve(); res.destroy(); }
  }, { onOpen: async () => { endedReady.resolve(); await endedRelease.promise; } });

  await withOpenProbe(large, async (probe) => {
    const { fh } = await openVettedReadFile(large, statSync(large));
    const rec = probe.handles[0];
    let nativeSettled = false;
    const closing = fh.close().then(() => { nativeSettled = true; });
    await bounded(rec.closed);
    ok(nativeSettled, 'fd-release barrier waits for the native close promise, not only its early event');
    await closing;
    ok(fdReleased(rec), 'settled native close releases the original fd');
  });

  // A blocked native sink exposes backpressure without timers or fake streams.
  await withOpenProbe(large, async (probe) => {
    const { fh } = await openVettedReadFile(large, statSync(large));
    const wrote = Promise.withResolvers();
    const sink = new Writable({ highWaterMark: 1, write(_chunk, _enc, cb) { wrote.resolve(cb); } });
    gw._pipe(sink, fh, {});
    const unblock = await bounded(wrote.promise);
    const rec = probe.handles[0];
    ok(sink.writableNeedDrain && rec.streams[0].isPaused(), 'normal pipe preserves native backpressure');
    const sourceClosed = once(rec.streams[0], 'close');
    sink.destroy();
    unblock();
    await bounded(Promise.all([sourceClosed, rec.closed]));
    ok(rec.streams[0].destroyed && rec.streams[0].closed && fdReleased(rec),
      'future response close releases stream and native fd',
      { destroyed: rec.streams[0].destroyed, closed: rec.streams[0].closed, fd: rec.fh.fd });
  });
}

/* ---- workbench page ------------------------------------------------------------ */
{
  console.log('workbench page:');
  // Windows forbids " < > : | ? * in filenames, so the hostile-name fixture is
  // chosen per platform: POSIX keeps the quote/angle-bracket case, Windows
  // exercises the HTML-entity and JSON-quote paths with characters that are
  // legal on NTFS (& ' # are all valid).
  const posixHostile = process.platform !== 'win32';
  const escName = posixHostile ? 'we"rd<name>.txt' : "we'r&d#name.txt";
  writeFileSync(join(root, escName), 'hello');
  const r = await hit(g(`/viewer?path=${encodeURIComponent(join(root, escName))}`));
  ok(r.res.status === 200, 'viewer 200');
  const csp = r.res.headers.get('content-security-policy') || '';
  ok(csp.includes("script-src 'unsafe-inline'") && csp.includes('connect-src'), 'viewer CSP present', csp.slice(0, 60));
  const html = r.body.toString('utf8');
  ok(html.includes('data-wb-theme="dark"'), 'theme attr embedded');
  if (posixHostile) {
    ok(!html.includes('<name>') && html.includes('&lt;name&gt;'), 'hostile name escaped in markup');
    ok(html.includes('\\u003c') || !html.includes('</script>\\n</'.slice(0, 0)), 'INIT embedded with < escaped');
    ok(html.includes(escName.replace(/"/g, '\\"')) || html.includes('we\\"rd'), 'path embedded safely in INIT');
  } else {
    ok(!/<name>/.test(html) && html.includes('&amp;'), 'hostile name HTML-escaped in markup (win32 variant)');
    ok(html.includes('\\u0026') || html.includes('&amp;'), 'ampersand escaped on the way into INIT (win32 variant)');
    ok(html.includes("we'r") || html.includes("we\\'r"), 'apostrophe survives into INIT (win32 variant)');
  }
  ok(html.includes('wb-table') && html.includes('parseCsv'), 'table machinery inlined');
  const r2 = await hit(g(`/viewer?path=${encodeURIComponent(join(root, 'tiny.png'))}`));
  ok(r2.res.status === 200 && r2.body.toString('utf8').includes('图片'), 'image viewer badge zh');
}

/* ---- v0.8: sandbox mounts & font kind -------------------------------------------- */
{
  console.log('v0.8 sandbox & font:');
  const site = join(root, 'site');
  mkdirSync(site);
  writeFileSync(join(site, 'index.html'), bytes('<!doctype html><link rel="stylesheet" href="./style.css"><script src="./app.js"></script><p>live</p>'));
  writeFileSync(join(site, 'style.css'), bytes('p{color:teal}'));
  writeFileSync(join(site, 'app.js'), bytes('document.title="ran"'));
  mkdirSync(join(site, 'assets'));
  writeFileSync(join(site, 'assets', 'a.png'), Buffer.from([1, 2, 3]));
  writeFileSync(join(site, 'secret.pem'), 'PRIVATE KEY-');
  writeFileSync(join(site, '.env.local'), 'SECRET=1');
  mkdirSync(join(site, '.zcode'), { recursive: true });
  writeFileSync(join(site, '.zcode', 'config.json'), '{}');
  symlinkSync(join(site, 'style.css'), join(site, 'in-link.txt'));     // symlink resolves inside jail → allowed
  const outside = mkdtempSync(join(tmpdir(), 'zprism-omni-out-'));
  writeFileSync(join(outside, 'out.txt'), 'outside');
  symlinkSync(join(outside, 'out.txt'), join(site, 'out-link.txt'));   // symlink leaves jail → blocked

  // font kind detection + forced binary
  writeFileSync(join(root, 'font.ttf'), Buffer.alloc(64, 1));
  writeFileSync(join(root, 'font.woff2'), Buffer.alloc(64, 2));
  let r = await hit(g(`/meta?path=${encodeURIComponent(join(root, 'font.ttf'))}`));
  let m = JSON.parse(r.body);
  ok(r.res.status === 200 && m.kind === 'font' && m.binary === true && m.mime === 'font/ttf',
    'font meta kind/binary/mime', { kind: m.kind, binary: m.binary, mime: m.mime });
  r = await hit(g(`/meta?path=${encodeURIComponent(join(root, 'font.woff2'))}`));
  m = JSON.parse(r.body);
  ok(m.kind === 'font' && m.mime === 'font/woff2', 'woff2 kind/mime', { kind: m.kind, mime: m.mime });

  // viewer ctx wiring: html gets a sandbox URL, text gets null
  r = await hit(g(`/viewer?path=${encodeURIComponent(join(root, 'page.html'))}`));
  let html = r.body.toString('utf8');
  const sm = /"sandboxUrl":"(http:\/\/127\.0\.0\.1:\d+\/sandbox\/([0-9a-f]+)\/([0-9a-f]+)\/page\.html)"/.exec(html);
  ok(Boolean(sm), 'html viewer INIT carries sandboxUrl', html.match(/"sandboxUrl":.{0,40}/)?.[0]);
  r = await hit(g(`/viewer?path=${encodeURIComponent(join(root, 'plain.txt'))}`));
  html = r.body.toString('utf8');
  ok(html.includes('"sandboxUrl":null'), 'text viewer sandboxUrl null');

  // the jail-serving group mounts site/index.html so the sibling fixtures apply
  r = await hit(g(`/viewer?path=${encodeURIComponent(join(site, 'index.html'))}`));
  const sj = /"sandboxUrl":"(http:\/\/127\.0\.0\.1:\d+\/sandbox\/([0-9a-f]+)\/([0-9a-f]+)\/index\.html)"/.exec(r.body.toString('utf8'));
  ok(Boolean(sj) && sj && sj[2] !== (sm ? sm[2] : ''), 'separate jail per root dir');
  const sbUrl = sj ? sj[1] : '';
  const sbBase = sbUrl.replace(/\/index\.html$/, '');
  r = await hit(sbUrl);
  ok(r.res.status === 200 && r.body.toString('utf8').includes('live'), 'sandbox serves the html');
  const scsp = r.res.headers.get('content-security-policy') || '';
  ok(scsp.includes('allow-scripts') && scsp.includes('sandbox'), 'sandbox html CSP runnable-but-opaque', scsp);
  r = await hit(sbBase + '/style.css');
  ok(r.res.status === 200 && r.res.headers.get('content-type').startsWith('text/css'), 'sibling asset served (relative path shape)');
  r = await hit(sbBase + '/assets/a.png');
  ok(r.res.status === 200, 'nested asset dir served');
  r = await hit(sbBase + '/in-link.txt');
  ok(r.res.status === 200 && r.body.toString('utf8').includes('p{color:teal}'), 'in-jail symlink allowed');
  r = await hit(sbBase + '/out-link.txt');
  ok(r.res.status === 403, 'symlink escaping jail → 403', r.res.status);
  r = await hit(sbBase + '/' + encodeURIComponent('../plain.txt'));
  ok(r.res.status === 403, 'encoded .. traversal → 403', r.res.status);
  // undici normalizes a bare %2e%2e segment before sending — a raw
  // http.request lets the SERVER see it, exercising the decode-then-resolve path
  r = await rawHit('/sandbox/' + (sj ? sj[2] : 'x') + '/' + (sj ? sj[3] : '') + '/%2e%2e/data.csv');
  ok(r.status === 403, 'dot-dot-by-another-name → 403 (server-side decode)', r.status);
  r = await hit(sbBase + '/secret.pem');
  ok(r.res.status === 403, 'sensitive file inside jail → 403', r.res.status);
  r = await hit(sbBase + '/.env.local');
  ok(r.res.status === 403, 'sensitive .env.local inside jail → 403', r.res.status);
  r = await hit(sbBase + '/.zcode/config.json');
  ok(r.res.status === 403, 'sensitive .zcode inside jail → 403', r.res.status);
  r = await hit(sbBase + '/missing.css');
  ok(r.res.status === 404, 'missing sibling → 404', r.res.status);
  r = await hit(sbBase + '/assets');
  ok(r.res.status === 400, 'directory → 400', r.res.status);
  r = await hit(sbBase + '/style.css', { headers: { Range: 'bytes=0-3' } });
  ok(r.res.status === 206 && r.body.toString('utf8') === 'p{co', 'Range 206 inside jail');
  r = await hit(base + '/sandbox/' + (sj ? sj[2] : 'x') + '/' + '0'.repeat(sj ? sj[3].length : 48) + '/index.html');
  ok(r.res.status === 404, 'wrong mount token → 404 (no existence leak)');
  r = await hit(base + '/sandbox/zzzz/tok/page.html');
  ok(r.res.status === 404, 'unknown mount id → 404');
  r = await hit(sbBase + '/style.css', { method: 'POST' });
  ok(r.res.status === 405, 'sandbox POST → 405', r.res.status);
  r = await hit(g(`/stream?path=${encodeURIComponent(join(root, 'page.html'))}`));
  ok((r.res.headers.get('content-security-policy') || '').includes("default-src 'none'"), 'stream html stays inert (regression)');

  // mount reuse + LRU cap 12
  r = await hit(g(`/viewer?path=${encodeURIComponent(join(root, 'page.html'))}`));
  const sm2 = /"sandboxUrl":"http:\/\/127\.0\.0\.1:\d+\/sandbox\/([0-9a-f]+)\//.exec(r.body.toString('utf8'));
  ok(sm2 && sm2[1] === sm[2], 'same dir reuses mount id');
  const evictUrls = [];
  for (let i = 0; i < 13; i++) {
    const d = join(root, 'e' + i);
    mkdirSync(d);
    writeFileSync(join(d, 'i.html'), bytes('<p>' + i + '</p>'));
    const vr = await hit(g(`/viewer?path=${encodeURIComponent(join(d, 'i.html'))}`));
    const mm = /"sandboxUrl":"(http:\/\/[^"]+\/i\.html)"/.exec(vr.body.toString('utf8'));
    evictUrls.push(mm ? mm[1] : '');
  }
  ok(gw.sandboxes.size === 12, 'mount LRU cap 12', gw.sandboxes.size);
  const oldest = await hit(evictUrls[0]);
  ok(oldest.res.status === 404, 'oldest mount evicted → 404');
  const newest = await hit(evictUrls[12]);
  ok(newest.res.status === 200, 'newest mount alive');
  rmSync(outside, { recursive: true, force: true });
}

/* ---- /session endpoint (v0.11 session following fast path) ---------------------- */
{
  console.log('/session endpoint:');
  // main gw has no sessionProvider → feature-off 403, even when authed
  const r403 = await hit(g('/session?sessionId=sess_aaaaaaaa-1111-2222-3333-444444444444'));
  ok(r403.res.status === 403, 'provider absent → 403 feature-off', r403.res.status);

  // unauthed against a provider-equipped gateway still 401 (gate precedes route)
  const gwSess = new OmniGateway({
    sessionProvider: async (sid) => {
      if (sid === 'sess_boom-0000') throw new Error('db gone');
      if (sid === 'sess_none-0000') return null;
      return {
        ctx: { sessionId: sid, tokens: 123_456, capacity: 1_048_576, input: 123_000, output: 456, cacheRead: 0, cacheWrite: 0, model: 'GLM-5.3-Flash', at: 1, compacted: false },
        speed: { sessionId: sid, sessionAvgTps: 42.0, lastTps: 40.0, lastTtftMs: 300, sampleCount: 3, subagentTokens: 0, subagentActive: false },
        wsRoot: '/tmp/ws-x',
      };
    },
  });
  const sessInfo = await gwSess.start();
  const sg = (p) => `${sessInfo.baseUrl}${p}${p.includes('?') ? '&' : '?'}token=${sessInfo.token}`;
  try {
    const rNoAuth = await fetch(`${sessInfo.baseUrl}/session?sessionId=sess_aaaaaaaa-1111-2222-3333-444444444444`);
    ok(rNoAuth.status === 401, 'unauthed /session → 401', rNoAuth.status);

    const rBad = await hit(sg('/session?sessionId=../etc/passwd'));
    ok(rBad.res.status === 400, 'non sess_ sessionId → 400 before provider', rBad.res.status);
    const rEmpty = await hit(sg('/session'));
    ok(rEmpty.res.status === 400, 'missing sessionId → 400', rEmpty.res.status);
    const rLong = await hit(sg(`/session?sessionId=sess_${'a'.repeat(81)}`));
    ok(rLong.res.status === 400, 'sessionId over the 80-char cap → 400', rLong.res.status);

    let providerTouches = 0;
    const gwProbe = new OmniGateway({ sessionProvider: async () => { providerTouches++; return null; } });
    const probeInfo = await gwProbe.start();
    const r404 = await fetch(`${probeInfo.baseUrl}/session?sessionId=sess_aaaaaaaa-1111-2222-3333-444444444444&token=${probeInfo.token}`);
    ok(r404.status === 404, 'provider null → 404 no snapshot', r404.status);
    ok(providerTouches === 1, 'null provider actually consulted (shape sanity)', providerTouches);
    const rBadProbe = await fetch(`${probeInfo.baseUrl}/session?sessionId=../etc/passwd&token=${probeInfo.token}`);
    ok(rBadProbe.status === 400 && providerTouches === 1,
      '400 fires before the provider is touched', providerTouches);
    await gwProbe.stop();

    const rNone = await hit(sg('/session?sessionId=sess_none-0000'));
    ok(rNone.res.status === 404, 'provider null (main gw) → 404', rNone.res.status);

    const rPart = new OmniGateway({ sessionProvider: async () => ({ ctx: { sessionId: 'x', tokens: 1 } }) });
    const partInfo = await rPart.start();
    const rPartial = await fetch(`${partInfo.baseUrl}/session?sessionId=sess_aaaaaaaa-1111-2222-3333-444444444444&token=${partInfo.token}`);
    const partBody = JSON.parse(await rPartial.text());
    ok(rPartial.status === 200 && partBody.ctx && partBody.speed === null && partBody.wsRoot === null,
      'partial snapshot → missing fields normalized to null', partBody);
    await rPart.stop();

    const rOk = await hit(sg('/session?sessionId=sess_aaaaaaaa-1111-2222-3333-444444444444'));
    const okBody = JSON.parse(rOk.body.toString('utf8'));
    ok(rOk.res.status === 200 && okBody.ok === true, 'authed /session → 200 snapshot', rOk.res.status);
    ok(okBody.ctx && okBody.ctx.sessionId === 'sess_aaaaaaaa-1111-2222-3333-444444444444' && okBody.ctx.tokens === 123_456,
      '/session echoes ctx scoped to the requested session', okBody.ctx);
    ok(okBody.speed && okBody.speed.sampleCount === 3 && okBody.wsRoot === '/tmp/ws-x',
      '/session carries speed + wsRoot', okBody);

    const rErr = await hit(sg('/session?sessionId=sess_boom-0000'));
    ok(rErr.res.status === 500, 'provider throw → 500 (never crashes the listener)', rErr.res.status);
    const rAfter = await hit(sg('/session?sessionId=sess_aaaaaaaa-1111-2222-3333-444444444444'));
    ok(rAfter.res.status === 200, 'listener survives provider throw', rAfter.res.status);
  } finally {
    await gwSess.stop();
  }
}

/* ---- POST /quota-refresh (manual quota refresh) -------------------------- */
{
  console.log('POST /quota-refresh:');
  const qPost = (url, body, headers = {}) => fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

  // main gw has no quotaRefresh provider → feature-off 403 even when authed
  const rOff = await qPost(`${base}/quota-refresh?token=${tok}`, { mode: 'force' });
  ok(rOff.status === 403, 'provider absent → 403 feature-off', rOff.status);

  const modes = [];
  const gwQ = new OmniGateway({
    quotaRefresh: async (mode) => {
      modes.push(mode);
      return mode === 'force' ? { ok: true, refreshed: true } : { ok: true, refreshed: false, reason: 'fresh' };
    },
  });
  const qInfo = await gwQ.start();
  const qUrl = `${qInfo.baseUrl}/quota-refresh`;
  try {
    const noAuth = await qPost(qUrl, { mode: 'force' });
    ok(noAuth.status === 401, 'unauthed → 401', noAuth.status);

    const qGet = await fetch(`${qUrl}?token=${qInfo.token}`);
    ok(qGet.status === 405, 'GET → 405', qGet.status);

    const badJson = await qPost(`${qUrl}?token=${qInfo.token}`, '{oops');
    ok(badJson.status === 400, 'bad JSON → 400', badJson.status);

    const badMode = await qPost(`${qUrl}?token=${qInfo.token}`, { mode: 'wat' });
    const badModeBody = await badMode.json();
    ok(badMode.status === 400 && badModeBody.ok === false && modes.length === 0,
      'unknown mode → 400 before the provider is touched', { status: badMode.status, body: badModeBody, modes });

    const force = await qPost(`${qUrl}?token=${qInfo.token}`, { mode: 'force' });
    const forceBody = await force.json();
    ok(force.status === 200 && forceBody.ok === true && forceBody.refreshed === true &&
       forceBody.reason === null && modes[0] === 'force',
      'force → 200 { ok, refreshed:true } and provider saw "force"',
      { status: force.status, body: forceBody, modes });

    const access = await qPost(qUrl, { mode: 'access' }, { 'x-zprism-token': qInfo.token });
    const accessBody = await access.json();
    ok(access.status === 200 && accessBody.ok === true && accessBody.refreshed === false &&
       accessBody.reason === 'fresh' && modes[1] === 'access',
      'access (header token) → 200 with refreshed:false + reason relayed',
      { status: access.status, body: accessBody, modes });
  } finally {
    await gwQ.stop();
  }

  // provider throw → 500, and the listener survives for the next request
  let boom = true;
  const gwThrow = new OmniGateway({
    quotaRefresh: async () => {
      if (boom) { boom = false; throw new Error('upstream exploded'); }
      return { ok: true, refreshed: true };
    },
  });
  const tInfo = await gwThrow.start();
  try {
    const tUrl = `${tInfo.baseUrl}/quota-refresh?token=${tInfo.token}`;
    const rBoom = await qPost(tUrl, { mode: 'force' });
    ok(rBoom.status === 500, 'provider throw → 500', rBoom.status);
    const rAfter = await qPost(tUrl, { mode: 'force' });
    ok(rAfter.status === 200, 'listener survives provider throw', rAfter.status);
  } finally {
    await gwThrow.stop();
  }

  /* Relay semantics (Q2): 200/ok answers the protocol, never the acquisition.
   * disposition + refreshId + per-source records must survive the gateway so a
   * page can tie its own click to the round that answered it. */
  const qd = { slowCalls: 0, slowOn: false, legacyOn: false };
  const gwQd = new OmniGateway({
    quotaRefresh: async () => {
      if (qd.slowOn) {
        qd.slowCalls++;
        await new Promise((r) => setTimeout(r, 400));
        return { ok: true, refreshed: false, disposition: 'inflight', refreshId: 'q7' };
      }
      if (qd.legacyOn) return { ok: true, refreshed: true };
      return {
        ok: true,
        refreshed: false,
        reason: 'partial',
        disposition: 'partial',
        refreshId: 'q42',
        sources: {
          monitor: { attemptResult: 'failed', errorClass: 'network', acquiredAt: null, pools: { fiveHour: false, weekly: false } },
          mcp: { attemptResult: 'ok', errorClass: null, acquiredAt: 1234, pools: { mcp: true } },
        },
      };
    },
  });
  const qdInfo = await gwQd.start();
  const qdUrl = `${qdInfo.baseUrl}/quota-refresh?token=${qdInfo.token}`;
  try {
    const qdPartial = await (await qPost(qdUrl, { mode: 'force' })).json();
    ok(qdPartial.ok === true && qdPartial.refreshed === false && qdPartial.disposition === 'partial' && qdPartial.refreshId === 'q42',
      'a partial round answers 200 without claiming a successful acquisition', qdPartial);
    ok(qdPartial.sources?.monitor?.errorClass === 'network' && qdPartial.sources.mcp.pools.mcp === true,
      'per-source attempt records ride the response', qdPartial.sources);

    qd.legacyOn = true;
    const qdLegacy = await (await qPost(qdUrl, { mode: 'force' })).json();
    qd.legacyOn = false;
    ok(qdLegacy.refreshed === true && qdLegacy.disposition === 'completed',
      'a provider without disposition keeps working (refreshed implies completed)', qdLegacy);

    // the client hangs up while the daemon round is still running
    qd.slowOn = true;
    const qdCtrl = new AbortController();
    const qdAbandoned = fetch(qdUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'force' }),
      signal: qdCtrl.signal,
    }).then(() => 'resolved', (e) => 'rejected:' + (e && e.name));
    setTimeout(() => qdCtrl.abort(), 80);
    const qdGone = await qdAbandoned;
    await new Promise((r) => setTimeout(r, 500)); // the provider finishes after the client left
    const qdHealth = await (await fetch(`${qdInfo.baseUrl}/health?token=${qdInfo.token}`)).json();
    ok(qdGone.startsWith('rejected:') && qdHealth.ok === true && qd.slowCalls === 1,
      'a client disconnect during refresh neither kills the listener nor double-runs the round',
      { qdGone, qdHealth, slowCalls: qd.slowCalls });
  } finally {
    await gwQd.stop();
  }
}

/* ---- POST /api/sandbox-theme (event-driven sandbox theme sync) ------------ */
{
  console.log('POST /api/sandbox-theme:');
  const sPost = (url, body, headers = {}) => fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const validSnap = {
    theme: 'forest', dark: true,
    scopes: { dark: 'forest', light: 'forest' },
    sig: 'forest|d|evt1',
    vars: { '--color-background-primary': '#101713', '--color-brand': '#2dd4bf' },
  };

  // main gw has no sandboxTheme provider → feature-off 403 even when authed
  const rOff = await sPost(`${base}/api/sandbox-theme?token=${tok}`, validSnap);
  ok(rOff.status === 403, 'provider absent → 403 feature-off', rOff.status);

  const seen = [];
  const gwS = new OmniGateway({
    sandboxTheme: async (snap) => {
      seen.push(snap);
      if (snap.sig === 'boom|d|x') throw new Error('provider exploded');
      if (snap.sig === 'dup|d|x') return { updated: false };
      if (snap.sig === 'quiet|d|x') return { updated: false, ignored: true };
      return { updated: true };
    },
  });
  const sInfo = await gwS.start();
  const sUrl = `${sInfo.baseUrl}/api/sandbox-theme`;
  try {
    const noAuth = await sPost(sUrl, validSnap);
    ok(noAuth.status === 401, 'unauthed → 401', noAuth.status);
    const wrongTok = await sPost(sUrl, validSnap, { 'x-zprism-token': '0'.repeat(64) });
    ok(wrongTok.status === 401, 'wrong token → 401', wrongTok.status);
    const sGet = await fetch(`${sUrl}?token=${sInfo.token}`);
    ok(sGet.status === 405, 'GET → 405', sGet.status);
    const sPut = await fetch(`${sUrl}?token=${sInfo.token}`, { method: 'PUT' });
    ok(sPut.status === 405, 'PUT → 405', sPut.status);
    const badJson = await sPost(`${sUrl}?token=${sInfo.token}`, '{oops');
    ok(badJson.status === 400, 'bad JSON → 400', badJson.status);

    const badShapes = [
      { ...validSnap, sig: undefined },
      { ...validSnap, sig: 7 },
      { ...validSnap, sig: '' },
      [],
      { theme: 'forest', dark: true, scopes: { dark: 'forest' }, sig: 'x|d|1' },
      { ...validSnap, vars: [] },
      { theme: 'forest', dark: true, sig: 'x|d|1', vars: {} },
      { ...validSnap, dark: 'yes' },
    ];
    const shapeStatuses = [];
    for (const body of badShapes) shapeStatuses.push((await sPost(`${sUrl}?token=${sInfo.token}`, body)).status);
    ok(shapeStatuses.every((s) => s === 400) && seen.length === 0,
      'invalid snapshot shapes → 400 before the provider is touched', { shapeStatuses, seen: seen.length });

    const big = await sPost(`${sUrl}?token=${sInfo.token}`, { ...validSnap, sig: 'big|d|x', vars: { pad: 'x'.repeat(33 * 1024) } });
    ok(big.status === 413 && seen.length === 0, 'oversize body (>32KB) → 413 before the provider is touched', { status: big.status, seen: seen.length });

    const r1 = await sPost(`${sUrl}?token=${sInfo.token}`, validSnap);
    const b1 = await r1.json();
    ok(r1.status === 200 && b1.ok === true && b1.updated === true && b1.ignored === false &&
       seen.length === 1 && seen[0].sig === validSnap.sig && seen[0].theme === 'forest' && seen[0].dark === true &&
       seen[0].vars['--color-background-primary'] === '#101713' && seen[0].scopes.dark === 'forest',
      'valid snapshot → 200 { ok, updated:true } with the full snapshot handed to the provider',
      { status: r1.status, body: b1, seen: seen[0] });

    const r2 = await sPost(sUrl, { ...validSnap, sig: 'dup|d|x' }, { 'x-zprism-token': sInfo.token });
    const b2 = await r2.json();
    ok(r2.status === 200 && b2.ok === true && b2.updated === false && b2.ignored === false && seen.length === 2,
      'header token + provider updated:false → 200 { ok, updated:false }', { status: r2.status, body: b2 });

    const r3 = await sPost(sUrl, { ...validSnap, sig: 'quiet|d|x' }, { 'x-zprism-token': sInfo.token });
    const b3 = await r3.json();
    ok(r3.status === 200 && b3.ok === true && b3.updated === false && b3.ignored === true,
      'provider ignored verdict is relayed (updated:false, ignored:true)', { status: r3.status, body: b3 });

    const rBoom = await sPost(`${sUrl}?token=${sInfo.token}`, { ...validSnap, sig: 'boom|d|x' });
    const bBoom = await rBoom.json();
    ok(rBoom.status === 500 && bBoom.ok === false && bBoom.error === 'Sandbox theme failed' && !/exploded/.test(JSON.stringify(bBoom)),
      'provider throw → 500 with a fixed error string (no provider internals leaked)', { status: rBoom.status, body: bBoom });

    const rAfter = await sPost(`${sUrl}?token=${sInfo.token}`, { ...validSnap, sig: 'forest|d|evt2' });
    const bAfter = await rAfter.json();
    ok(rAfter.status === 200 && bAfter.updated === true && seen.length === 5,
      'listener survives provider throw', { status: rAfter.status, body: bAfter, seen: seen.length });
  } finally {
    await gwS.stop();
  }
}

/* ---- POST /transcript (outline heading index) ---------------------------- */
{
  console.log('POST /transcript:');
  const TX_SID = 'sess_txgw1111-1111-2222-3333-444444444444';
  const tPost = (url, body, headers = {}, raw = false) => fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: raw ? body : (typeof body === 'string' ? body : JSON.stringify(body)),
  });

  // the main gateway has no transcriptProvider → feature-off 403, even authed
  const off = await tPost(`${base}/transcript?token=${tok}`, { session: TX_SID, ids: ['msg_aaaaaaaa'] });
  ok(off.status === 403, 'provider absent → 403 feature-off', off.status);

  const seen = [];
  const gwTx = new OmniGateway({
    transcriptProvider: (sid, ids) => {
      seen.push({ sid, n: ids.length });
      if (sid === 'sess_boom1111-1111-2222-3333-444444444444') throw new Error('db vanished');
      if (sid === 'sess_nodb1111-1111-2222-3333-444444444444') return { ok: false, turns: [], reason: 'no-db' };
      if (sid === 'sess_part1111-1111-2222-3333-444444444444') return { ok: true, turns: [{ id: ids[0], h: [[2, 'x']] }] };
      return {
        ok: true, sessionId: sid, stamp: 99, cached: true, missing: 1, truncated: 'headings', ms: 7,
        turns: [{ id: 'msg_aaaaaaaa', h: [[1, 'T1'], [2, 'T2']], w: 42 }, { id: 'msg_bbbbbbbb', h: [], w: 7 }],
      };
    },
  });
  const xInfo = await gwTx.start();
  const xUrl = `${xInfo.baseUrl}/transcript`;
  try {
    const noAuth = await tPost(xUrl, { session: TX_SID, ids: [] });
    ok(noAuth.status === 401, 'unauthed → 401 (gate precedes the route)', noAuth.status);

    const viaGet = await fetch(`${xUrl}?token=${xInfo.token}`);
    ok(viaGet.status === 405, 'GET → 405 (a scan is never reachable by link navigation)', viaGet.status);

    const badJson = await tPost(`${xUrl}?token=${xInfo.token}`, '{oops');
    ok(badJson.status === 400, 'bad JSON → 400', badJson.status);

    const big = await tPost(`${xUrl}?token=${xInfo.token}`,
      JSON.stringify({ session: TX_SID, ids: Array.from({ length: 3000 }, () => 'msg_' + 'a'.repeat(60)) }));
    ok(big.status === 413, 'body over the 64KB read cap → 413', big.status);

    const asArray = await tPost(`${xUrl}?token=${xInfo.token}`, [1, 2]);
    ok(asArray.status === 400, 'a JSON array body → 400, not a provider call', asArray.status);

    const before = seen.length;
    const badSid = await tPost(`${xUrl}?token=${xInfo.token}`, { session: '../../etc/passwd', ids: ['msg_aaaaaaaa'] });
    const shortSid = await tPost(`${xUrl}?token=${xInfo.token}`, { session: 'sess_ab', ids: ['msg_aaaaaaaa'] });
    ok(badSid.status === 400 && shortSid.status === 400 && seen.length === before,
      'a session outside the host shape → 400 before the provider is touched', { badSid: badSid.status, shortSid: shortSid.status, seen: seen.length });

    const junkIds = await tPost(`${xUrl}?token=${xInfo.token}`, { session: TX_SID, ids: 'msg_aaaaaaaa' });
    const objIds = await tPost(`${xUrl}?token=${xInfo.token}`, { session: TX_SID, ids: [{ id: 'msg_aaaaaaaa' }] });
    const tooMany = await tPost(`${xUrl}?token=${xInfo.token}`,
      { session: TX_SID, ids: Array.from({ length: 601 }, (_, i) => `msg_id${String(i).padStart(6, '0')}`) });
    ok(junkIds.status === 400 && objIds.status === 400 && tooMany.status === 400 && seen.length === before,
      'non-array / non-string / >600 ids → 400, provider untouched', {
        junk: junkIds.status, obj: objIds.status, many: tooMany.status, seen: seen.length,
      });

    const good = await tPost(`${xUrl}?token=${xInfo.token}`, { session: TX_SID, ids: ['msg_aaaaaaaa', 'msg_bbbbbbbb'] });
    const goodBody = await good.json();
    ok(good.status === 200 && goodBody.ok === true && goodBody.available === true &&
       goodBody.turns.length === 2 && goodBody.turns[0].h[0][1] === 'T1' && goodBody.turns[0].w === 42,
      'authed POST → 200 turn index with headings + words', { status: good.status, turns: goodBody.turns });
    ok(goodBody.session === TX_SID && goodBody.stamp === '99' && goodBody.cached === true &&
       goodBody.missing === 1 && goodBody.truncated === 'headings' && goodBody.ms === 7,
      '/transcript echoes the alignment contract (session, stamp, missing, truncated, ms, cached)', goodBody);
    ok(seen[0].sid === TX_SID && seen[0].n === 2, 'the provider receives (session, ids) exactly as the page sent them', seen[0]);

    const headerAuth = await tPost(xUrl, { session: TX_SID, ids: ['msg_aaaaaaaa'] }, { 'x-zprism-token': xInfo.token });
    ok(headerAuth.status === 200, 'header-only token works for POST too', headerAuth.status);

    const partial = await tPost(`${xUrl}?token=${xInfo.token}`,
      { session: 'sess_part1111-1111-2222-3333-444444444444', ids: ['msg_cccccccc'] });
    const partialBody = await partial.json();
    ok(partial.status === 200 && partialBody.available === true && partialBody.missing === 0 &&
       partialBody.truncated === '' && partialBody.stamp === '' && partialBody.cached === false,
      'a bare provider answer still answers the numeric contract flat (missing/truncated/stamp/cached)', partialBody);
    ok(partialBody.turns.length === 1 && partialBody.turns[0].id === 'msg_cccccccc' &&
       partialBody.turns[0].h[0][0] === 2 && partialBody.turns[0].w === undefined,
      'turns relay verbatim — the page owns normalizing absent fields (Number(w) || 0)', partialBody.turns);

    const nodb = await tPost(`${xUrl}?token=${xInfo.token}`,
      { session: 'sess_nodb1111-1111-2222-3333-444444444444', ids: ['msg_aaaaaaaa'] });
    const nodbBody = await nodb.json();
    ok(nodb.status === 200 && nodbBody.ok === true && nodbBody.available === false &&
       nodbBody.turns.length === 0 && nodbBody.reason === 'no-db',
      'no database → 200 available:false (the rail keeps listing prompts)', nodbBody);

    const boom = await tPost(`${xUrl}?token=${xInfo.token}`,
      { session: 'sess_boom1111-1111-2222-3333-444444444444', ids: ['msg_aaaaaaaa'] });
    ok(boom.status === 500, 'provider throw → 500', boom.status);
    const alive = await tPost(`${xUrl}?token=${xInfo.token}`, { session: TX_SID, ids: ['msg_aaaaaaaa'] });
    ok(alive.status === 200, 'listener survives provider throw', alive.status);
  } finally {
    await gwTx.stop();
  }
}

/* ---- /open-with/apps & POST /open-with (v0.14.1) ------------------------ */
{
  console.log('/open-with (whitelist apps, header-only auth, spawn args):');
  // GH runners expose %TEMP% as an NTFS junction: mkdtempSync spelling and
  // realpathSync spelling diverge (two user-name segments in one tree). The
  // gateway vetts/launches via realpath, so every fixture path handed to it
  // must use the same canonical spelling or string comparisons mismatch.
  // On Windows the whole fixture tree is planted under USERPROFILE (see the
  // root const), so native realpath and vetFile's promises realpath agree by
  // construction; realpathSync.native is still the right derivation because
  // it is the same libuv binding vetFile exercises.
  const rootReal = realpathSync.native(root);
  const fakeApps = join(rootReal, 'Applications');
  // Windows has no POSIX exec bit: statSync().mode & 0o111 is always 0 there,
  // so on that host every fixture CLI would look non-executable and the whole
  // whitelist would collapse to the bundle-only entries (Xcode/Ghostty).
  // The production rule stays "mode & 0o111"; the fixture remembers which
  // paths were created 0644 and injects the equivalent predicate instead.
  const nonExecPaths = new Set();
  // realpathSync.native == fs.promises.realpath (same libuv binding). The JS
  // realpathSync keeps the input spelling on GH runners where %TEMP% differs
  // from the real profile name (nodejs/node#50019), so the fixture must use
  // the same implementation the gateway's vetFile uses (promises realpath).
  const realpathOr = (p) => { try { return realpathSync.native(p); } catch { return p; } };
  const mkCliApp = (bundleRel, cliRel, mode = 0o755) => {
    const cliFull = join(fakeApps, bundleRel, cliRel);
    mkdirSync(join(cliFull, '..'), { recursive: true });
    writeFileSync(cliFull, '#!/bin/sh\nexit 0\n');
    chmodSync(cliFull, mode);
    if ((mode & 0o111) === 0) nonExecPaths.add(realpathOr(cliFull));
    return realpathOr(cliFull);
  };
  // Injected only where the host cannot express the POSIX bit.
  const execOpts = process.platform === 'win32'
    ? { isExecutable: (cliPath) => !nonExecPaths.has(realpathOr(cliPath)) }
    : {};
  const cursorCli = mkCliApp('Cursor.app', 'Contents/Resources/app/bin/cursor');  const vscodeCli = mkCliApp('Visual Studio Code.app', 'Contents/Resources/app/bin/code');
  const zedCli = mkCliApp('Zed.app', 'Contents/MacOS/cli');
  const ideaCli = mkCliApp('IntelliJ IDEA.app', 'Contents/MacOS/idea');
  mkCliApp('Trae.app', 'Contents/Resources/app/bin/trae', 0o644); // non-executable -> ignored
  mkdirSync(join(fakeApps, 'Xcode.app', 'Contents'), { recursive: true });
  mkdirSync(join(fakeApps, 'Ghostty.app', 'Contents'), { recursive: true });
  mkdirSync(join(fakeApps, 'EvilApp.app', 'Contents'), { recursive: true }); // non-whitelisted -> ignored

  clearOpenWithCache();
  const nonDarwin = discoverOpenWithApps({ platform: 'linux', appsDirs: [fakeApps], noCache: true, ...execOpts });
  ok(Array.isArray(nonDarwin) && nonDarwin.length === 0, 'discoverOpenWithApps returns [] on non-darwin');

  const darwinApps = discoverOpenWithApps({ platform: 'darwin', appsDirs: [fakeApps], noCache: true, ...execOpts });
  ok(
    darwinApps.some((a) => a.id === 'cursor' && a.kind === 'editor') &&
    darwinApps.some((a) => a.id === 'zed' && a.kind === 'editor') &&
    darwinApps.some((a) => a.id === 'idea' && a.kind === 'editor') &&
    darwinApps.some((a) => a.id === 'xcode' && a.kind === 'editor') &&
    darwinApps.some((a) => a.id === 'ghostty' && a.kind === 'terminal') &&
    !darwinApps.some((a) => a.id === 'trae') &&
    !darwinApps.some((a) => /evil/i.test(a.id)),
    'discoverOpenWithApps discovers whitelisted executable editors & terminals only',
    darwinApps,
  );

  // 60s cache hit test
  const cachedA = discoverOpenWithApps({ platform: 'darwin', appsDirs: [fakeApps], ...execOpts });
  const cachedB = discoverOpenWithApps({ platform: 'darwin', appsDirs: [fakeApps], ...execOpts });
  ok(cachedA.length === cachedB.length && cachedA.length === 6, 'discoverOpenWithApps caches 6-app list', cachedA);

  const spawns = [];
  const mockSpawn = (command, args, opts) => {
    let unrefed = false;
    spawns.push({ command, args, opts, get unrefed() { return unrefed; } });
    return {
      on() {},
      unref() { unrefed = true; },
    };
  };

  const gwOpen = new OmniGateway({
    openWith: { appsDirs: [fakeApps], platform: 'darwin', noCache: true, spawnImpl: mockSpawn, ...execOpts },
  });
  const openInfo = await gwOpen.start();
  const oBase = openInfo.baseUrl;
  const oTok = openInfo.token;
  const oHdr = { 'X-ZPrism-Token': oTok, 'Content-Type': 'application/json' };
  const realRoot = rootReal;
  const realPlain = join(rootReal, 'plain.txt');
  const realDirD = join(rootReal, 'dir.d');
  symlinkSync(join(root, '.ssh', 'id_rsa'), join(root, 'ssh-file-link.txt'));
  symlinkSync(join(root, '.ssh'), join(root, 'ssh-dir-link'));
  writeFileSync(join(root, '.env'), 'SECRET=1\n');
  writeFileSync(join(root, '.ENV.LOCAL'), 'SECRET=2\n');

  try {
    // GET /open-with/apps
    const appsUnauth = await fetch(`${oBase}/open-with/apps`);
    ok(appsUnauth.status === 401, 'GET /open-with/apps without token → 401', appsUnauth.status);
    const appsRes = await fetch(`${oBase}/open-with/apps`, { headers: { 'X-ZPrism-Token': oTok } });
    const appsText = await appsRes.text();
    const appsJson = JSON.parse(appsText);
    ok(
      appsRes.status === 200 &&
      appsJson.ok === true &&
      appsJson.apps.length === 6 &&
      appsJson.apps.every((a) => Object.keys(a).sort().join(',') === 'id,kind,label') &&
      !appsText.includes(fakeApps) &&
      !appsText.includes('Contents'),
      'GET /open-with/apps returns {id,label,kind} only and never leaks local paths',
      appsJson,
    );

    // POST /open-with header-only auth (explicitly rejects query-token)
    const rQueryOnly = await fetch(`${oBase}/open-with?token=${oTok}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: realPlain, appId: 'cursor', line: 10 }),
    });
    ok(rQueryOnly.status === 401 && spawns.length === 0, 'POST /open-with rejects query-token auth → 401', rQueryOnly.status);

    const rBothTok = await fetch(`${oBase}/open-with?token=${oTok}`, {
      method: 'POST',
      headers: oHdr,
      body: JSON.stringify({ path: realPlain, appId: 'cursor', line: 10 }),
    });
    ok(rBothTok.status === 401 && spawns.length === 0, 'POST /open-with rejects URL ?token= even with header → 401', rBothTok.status);

    const rWrongMethod = await fetch(`${oBase}/open-with`, { headers: { 'X-ZPrism-Token': oTok } });
    ok(rWrongMethod.status === 405, 'GET /open-with → 405', rWrongMethod.status);

    // Validation & path guards
    const postOpen = async (bodyObj) => {
      const r = await fetch(`${oBase}/open-with`, {
        method: 'POST',
        headers: oHdr,
        body: JSON.stringify(bodyObj),
      });
      return { status: r.status, body: await r.json().catch(() => ({})) };
    };

    const rBadApp = await postOpen({ path: realPlain, appId: 'evilapp' });
    ok(rBadApp.status === 400, 'non-whitelisted appId → 400', rBadApp);

    const rNoApp = await postOpen({ path: realPlain });
    ok(rNoApp.status === 400, 'missing appId → 400', rNoApp);

    const rLine0 = await postOpen({ path: realPlain, appId: 'cursor', line: 0 });
    const rLineBig = await postOpen({ path: realPlain, appId: 'cursor', line: 1_000_001 });
    const rLineStr = await postOpen({ path: realPlain, appId: 'cursor', line: '10' });
    const rLineFloat = await postOpen({ path: realPlain, appId: 'cursor', line: 12.5 });
    const rColNoLine = await postOpen({ path: realPlain, appId: 'cursor', column: 5 });
    const rColBig = await postOpen({ path: realPlain, appId: 'cursor', line: 10, column: 1_000_001 });
    ok(
      rLine0.status === 400 && rLineBig.status === 400 && rLineStr.status === 400 &&
      rLineFloat.status === 400 && rColNoLine.status === 400 && rColBig.status === 400,
      'invalid / out-of-range line or column → 400',
      { rLine0, rLineBig, rLineStr, rLineFloat, rColNoLine, rColBig },
    );

    const rSensSsh = await postOpen({ path: join(root, '.ssh', 'id_rsa'), appId: 'cursor' });
    const rSensEnv = await postOpen({ path: join(root, '.env'), appId: 'cursor' });
    const rSensEnvVar = await postOpen({ path: join(root, '.ENV.LOCAL'), appId: 'cursor' });
    const rSensZcode = await postOpen({ path: join(root, '.zcode', 'v2', 'config.json'), appId: 'cursor' });
    const rSensUnc = await postOpen({ path: '\\\\server\\share\\x.txt', appId: 'cursor' });
    const rSensSymlinkFile = await postOpen({ path: join(root, 'ssh-file-link.txt'), appId: 'cursor' });
    const rSensSymlinkDir = await postOpen({ path: join(root, 'ssh-dir-link'), appId: 'ghostty' });
    const rSensDir = await postOpen({ path: join(root, '.ssh'), appId: 'ghostty' });
    ok(
      rSensSsh.status === 403 && rSensEnv.status === 403 && rSensEnvVar.status === 403 && rSensZcode.status === 403 && rSensUnc.status === 403 &&
      rSensSymlinkFile.status === 403 && rSensSymlinkDir.status === 403 && rSensDir.status === 403 &&
      spawns.length === 0,
      'sensitive files/dirs (.env*/.zcode/.ssh), UNC, and symlinks into .ssh blocked → 403',
      { rSensSsh, rSensEnv, rSensEnvVar, rSensZcode, rSensUnc, rSensSymlinkFile, rSensSymlinkDir, rSensDir },
    );

    const rMiss = await postOpen({ path: join(root, 'missing-open.txt'), appId: 'cursor' });
    ok(rMiss.status === 404 && spawns.length === 0, 'missing file → 404', rMiss);

    // Editor & terminal CLI arg construction via mock spawn
    const rCursor = await postOpen({ path: join(root, 'plain.txt'), appId: 'cursor', line: 42, column: 7 });
    const s0 = spawns[spawns.length - 1];
    ok(
      rCursor.status === 200 &&
      s0.command === cursorCli &&
      JSON.stringify(s0.args) === JSON.stringify(['-g', `${realPlain}:42:7`]) &&
      s0.opts.detached === true && s0.opts.stdio === 'ignore' && s0.opts.shell === false && s0.unrefed === true,
      'vscode/cursor style builds `cli -g file:L:C` with detached+shell:false+unref',
      { rCursor, s0 },
    );

    const rVscodeNoLine = await postOpen({ path: join(root, 'plain.txt'), appId: 'vscode' });
    const s1 = spawns[spawns.length - 1];
    ok(
      rVscodeNoLine.status === 200 && s1.command === vscodeCli &&
      JSON.stringify(s1.args) === JSON.stringify([realPlain]),
      'vscode without line passes plain realpath',
      s1,
    );

    const rZed = await postOpen({ path: join(root, 'plain.txt'), appId: 'zed', line: 12, column: 3 });
    const s2 = spawns[spawns.length - 1];
    ok(
      rZed.status === 200 && s2.command === zedCli &&
      JSON.stringify(s2.args) === JSON.stringify([`${realPlain}:12:3`]),
      'zed style builds `cli file:L:C`',
      s2,
    );

    const rIdea = await postOpen({ path: join(root, 'plain.txt'), appId: 'idea', line: 99, column: 4 });
    const s3 = spawns[spawns.length - 1];
    ok(
      rIdea.status === 200 && s3.command === ideaCli &&
      JSON.stringify(s3.args) === JSON.stringify(['--line', '99', '--column', '4', realPlain]),
      'jetbrains style builds `cli --line L --column C file`',
      s3,
    );

    const rXcode = await postOpen({ path: join(root, 'plain.txt'), appId: 'xcode', line: 5 });
    const s4 = spawns[spawns.length - 1];
    ok(
      rXcode.status === 200 && s4.command === '/usr/bin/open' &&
      JSON.stringify(s4.args) === JSON.stringify(['-a', join(fakeApps, 'Xcode.app'), realPlain]),
      'xcode uses `/usr/bin/open -a Xcode.app file`',
      s4,
    );

    const rTermFile = await postOpen({ path: join(root, 'plain.txt'), appId: 'ghostty', line: 5 });
    const s5 = spawns[spawns.length - 1];
    ok(
      rTermFile.status === 200 && s5.command === '/usr/bin/open' &&
      JSON.stringify(s5.args) === JSON.stringify(['-a', join(fakeApps, 'Ghostty.app'), realRoot]),
      'terminal on file target opens parent directory via `open -a`',
      s5,
    );

    const rTermDir = await postOpen({ path: join(root, 'dir.d'), appId: 'ghostty' });
    const s6 = spawns[spawns.length - 1];
    ok(
      rTermDir.status === 200 && s6.command === '/usr/bin/open' &&
      JSON.stringify(s6.args) === JSON.stringify(['-a', join(fakeApps, 'Ghostty.app'), realDirD]),
      'terminal on directory target opens directory itself via `open -a`',
      s6,
    );

    // Feature-off gateway returns 403 when openWith: false
    const gwOff = new OmniGateway({ openWith: false });
    const offInfo = await gwOff.start();
    try {
      const rAppsOff = await fetch(`${offInfo.baseUrl}/open-with/apps`, { headers: { 'X-ZPrism-Token': offInfo.token } });
      const rPostOff = await fetch(`${offInfo.baseUrl}/open-with`, {
        method: 'POST',
        headers: { 'X-ZPrism-Token': offInfo.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: realPlain, appId: 'cursor' }),
      });
      ok(rAppsOff.status === 403 && rPostOff.status === 403, 'openWith:false answers 403 on both routes', {
        apps: rAppsOff.status, post: rPostOff.status,
      });
    } finally {
      await gwOff.stop();
    }
  } finally {
    await gwOpen.stop();
    clearOpenWithCache();
  }
}

/* ---- POST /api/translate (submit / retry / cancel over a mocked upstream) -- */
{
  console.log('POST /api/translate:');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // feature-off gate on the shared gateway first
  const rOff = await fetch(`${base}/api/translate`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-zprism-token': tok }, body: JSON.stringify({ text: 'x' }),
  });
  ok(rOff.status === 403, 'translate provider absent → 403 feature-off', rOff.status);

  const gtxBody = (t) => JSON.stringify([[[t, 'en', null, null, 1]], null, 'en']);
  const edgeBody = (t) => JSON.stringify([{ detectedLanguage: 'en', translations: [{ text: t, to: 'zh-Hans' }] }]);
  /* The mock echoes the request text into the reply, so a ledger replay from
   * the WRONG window is directly observable in the translated payload. */
  const up = { mode: 'fail', gtxCalls: 0, edgeCalls: 0, signals: [], hangResolve: null };
  const mockFetch = (url, init = {}) => {
    const isGtx = String(url).includes('translate_a/single');
    if (isGtx) up.gtxCalls++; else up.edgeCalls++;
    up.signals.push(init.signal || null);
    if (up.mode === 'hang') {
      return new Promise((resolve, reject) => {
        const sig = init.signal;
        const onAbort = () => { if (sig) sig.removeEventListener('abort', onAbort); reject(Object.assign(new Error('mock aborted'), { name: 'AbortError' })); };
        if (sig && sig.aborted) return onAbort();
        if (sig) sig.addEventListener('abort', onAbort, { once: true });
        up.hangResolve = () => resolve({ ok: true, status: 200, text: async () => gtxBody('hang-answer'), json: async () => JSON.parse(gtxBody('hang-answer')) });
      });
    }
    if (up.mode === 'success') {
      let q = '';
      if (isGtx) q = decodeURIComponent(String(init.body || '').replace(/^q=/, ''));
      else { try { q = JSON.parse(String(init.body || '[]'))[0] || ''; } catch { /* not ours */ } }
      return { ok: true, status: 200, text: async () => (isGtx ? gtxBody('译:' + q) : edgeBody('译:' + q)) };
    }
    return { ok: false, status: 503, text: async () => 'upstream down' };
  };

  /* Deterministic clock: the recovery ladder (2s/4s/8s backoff, 120s cycle) is
   * stepped by moving simNow, never by sleeping. */
  let simNow = 1_800_000_000_000;
  setTranslateClock(() => simNow);
  cacheClear();
  resetTranslateSticky();
  resetMtRecovery();

  const gwT = new OmniGateway({ translate: { allowMock: false, glmApiKey: null, glmModel: null, fetchImpl: mockFetch } });
  const tInfo = await gwT.start();
  const tBase = tInfo.baseUrl;
  const tTok = tInfo.token;
  try {
    const postT = async (body, { signal } = {}) => {
      const r = await fetch(`${tBase}/api/translate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-zprism-token': tTok },
        body: JSON.stringify(body),
        signal,
      });
      let j = null;
      try { j = await r.json(); } catch { /* socket destroyed on the cancel path */ }
      return { status: r.status, body: j };
    };
    const ids = (owner, sess, task) => ({ ownerId: owner, sessionId: sess, taskId: task });
    const step = (ms) => { simNow += ms; };

    /* Phase 1 — window W burns the whole recovery budget: one failed round per
     * backoff step, then the cycle stops as exhausted. */
    const W = ids('ownerW', 'sessW', 'taskW');
    const wText = 'warmup window text alpha';
    let r = await postT({ op: 'submit', ...W, text: wText, target: 'zh-CN' });
    ok(r.status === 202 && r.body.status === 'waiting' && r.body.cycleId && r.body.attempt === 1,
      'the first upstream failure opens a recovery cycle (waiting + cycleId)', r);
    const steps = [[2000, 2], [4000, 3]];
    for (const [wait, attempt] of steps) {
      step(wait);
      r = await postT({ op: 'submit', ...W, text: wText, target: 'zh-CN' });
      ok(r.status === 202 && r.body.status === 'waiting' && r.body.attempt === attempt,
        `backoff step ${attempt}: the round is scheduled, not silently dropped`, r);
    }
    step(8000);
    r = await postT({ op: 'submit', ...W, text: wText, target: 'zh-CN' });
    ok(r.status === 503 && r.body.status === 'exhausted' && r.body.cycleId && r.body.attempt === 4,
      'the fourth failed round exhausts the recovery cycle (503, no more rounds)', r);
    ok(gwT.thoughtTasks.get('ownerW sessW taskW')?.state === 'pending',
      'the window that ran the rounds stays a live task', [...gwT.thoughtTasks.keys()]);

    /* Phase 2 — a window whose FIRST submission was refused must still own a
     * live task, or its retry would be answered 409 and never recover. */
    const X = ids('ownerX', 'sessX', 'taskX');
    const xText = 'fresh window text bravo';
    const rx = await postT({ op: 'submit', ...X, text: xText, target: 'zh-CN' });
    const gtxBeforeX = up.gtxCalls;
    ok(rx.status === 503 && rx.body.status === 'exhausted' && up.gtxCalls === gtxBeforeX,
      'a first submission during exhaustion is refused with zero outbound work', { rx, gtx: up.gtxCalls });
    ok(gwT.thoughtTasks.has('ownerX sessX taskX'),
      'the refused submission still registers a live task for its retry', [...gwT.thoughtTasks.keys()]);
    up.mode = 'success';
    const rxRetry = await postT({ op: 'retry', ...X, actionId: 'act-shared', expectedCycleId: rx.body.cycleId, text: xText, target: 'zh-CN' });
    ok(rxRetry.status === 200 && rxRetry.body.status === 'result' && rxRetry.body.translated === '译:' + xText,
      'retry after a refused submission runs its own recovery round to a result', rxRetry);
    ok(up.gtxCalls > gtxBeforeX, 'the recovery retry actually reached the upstream', { before: gtxBeforeX, after: up.gtxCalls });

    /* Phase 3 — the same actionId arriving from a DIFFERENT window must not be
     * answered from the first window's ledger entry. */
    const Y = ids('ownerY', 'sessY', 'taskY');
    const yText = 'second window text charlie';
    up.mode = 'fail';
    const ry = await postT({ op: 'submit', ...Y, text: yText, target: 'zh-CN' });
    ok(ry.status === 202 && ry.body.status === 'waiting' && ry.body.cycleId,
      'window Y opens its own failure cycle once the channel is healthy again', ry);
    const gtxBeforeY = up.gtxCalls;
    up.mode = 'success';
    const ryRetry = await postT({ op: 'retry', ...Y, actionId: 'act-shared', expectedCycleId: ry.body.cycleId, text: yText, target: 'zh-CN' });
    ok(ryRetry.status === 200 && ryRetry.body.translated === '译:' + yText,
      'the same actionId from another window runs its own round, never replays the first window\'s answer', ryRetry);
    ok(up.gtxCalls > gtxBeforeY, 'the second window\'s retry reached the upstream too', { before: gtxBeforeY, after: up.gtxCalls });
    const ledgerKeys = [...gwT.thoughtActions.keys()];
    ok(ledgerKeys.length === 2 && new Set(ledgerKeys).size === 2 && ledgerKeys.every((k) => k.endsWith('#act-shared')),
      'the action ledger is scoped per task key, not per bare actionId', ledgerKeys);
    const gtxAfterY = up.gtxCalls;
    const ryReplay = await postT({ op: 'retry', ...Y, actionId: 'act-shared', expectedCycleId: ry.body.cycleId, text: yText, target: 'zh-CN' });
    ok(ryReplay.status === 200 && ryReplay.body.translated === ryRetry.body.translated && up.gtxCalls === gtxAfterY,
      'a replayed actionId from the SAME window still answers from the ledger with zero upstream work',
      { ryReplay, before: gtxAfterY, after: up.gtxCalls });

    /* Phase 4 — cancel while a retry round is parked at the upstream: the
     * signal the round handed upstream must be the task's own controller. */
    const C = ids('ownerC', 'sessC', 'taskC');
    const cText = 'cancel window text delta';
    up.mode = 'fail';
    const rc = await postT({ op: 'submit', ...C, text: cText, target: 'zh-CN' });
    ok(rc.status === 202 && rc.body.cycleId, 'window C opens a failure cycle for the cancel probe', rc);
    up.mode = 'hang';
    const hangFetch = postT({ op: 'retry', ...C, actionId: 'act-cancel', expectedCycleId: rc.body.cycleId, text: cText, target: 'zh-CN' },
      { signal: AbortSignal.timeout(10_000) });
    // handlers attach BEFORE the cancel: the gateway aborts the round synchronously
    // inside the cancel request, so the socket can die while we are still awaiting
    const hangSettled = hangFetch.then(() => 'resolved', (e) => 'rejected:' + (e && e.name));
    await sleep(150);
    const inSignal = up.signals[up.signals.length - 1];
    ok(up.hangResolve && inSignal, 'the retry round is parked at the mocked upstream with a live signal', { parked: Boolean(up.hangResolve) });
    await postT({ op: 'cancel', ...C });
    await sleep(150);
    ok(inSignal && inSignal.aborted === true,
      'cancel aborts the signal the retry round handed to the upstream', inSignal && inSignal.aborted);
    const settled = await Promise.race([hangSettled, sleep(4000).then(() => 'timeout')]);
    ok(settled !== 'timeout', 'the cancelled retry request settles promptly instead of hanging forever', settled);
    up.mode = 'success';
    if (up.hangResolve) { const hr = up.hangResolve; up.hangResolve = null; hr(); }

    /* Phase 5 — the MAX_INFLIGHT busy refusal must also register the task:
     * the two parked rounds hold both slots, the third window is told busy. */
    // the cancel probe left the shared cycle waiting; the seam resets it so both
    // H-rounds are healthy first attempts, which is what MAX_INFLIGHT actually gates
    resetMtRecovery();
    up.mode = 'hang';
    const H1 = ids('ownerH', 'sessH', 'taskH1');
    const H2 = ids('ownerH', 'sessH', 'taskH2');
    const H3 = ids('ownerH', 'sessH', 'taskH3');
    const h1 = postT({ op: 'submit', ...H1, text: 'inflight text one', target: 'zh-CN' }, { signal: AbortSignal.timeout(10_000) });
    const h1s = h1.then(() => 'resolved', (e) => 'rejected:' + (e && e.name));
    await sleep(120);
    const h2 = postT({ op: 'submit', ...H2, text: 'inflight text two', target: 'zh-CN' }, { signal: AbortSignal.timeout(10_000) });
    const h2s = h2.then(() => 'resolved', (e) => 'rejected:' + (e && e.name));
    await sleep(120);
    const h3 = await postT({ op: 'submit', ...H3, text: 'inflight text three', target: 'zh-CN' });
    ok(h3.status === 429 && h3.body.status === 'busy', 'the third concurrent round is refused busy (local admission)', h3);
    ok(gwT.thoughtTasks.has('ownerH sessH taskH3'),
      'the busy refusal also registers the task so a later retry is not 409', [...gwT.thoughtTasks.keys()]);
    await postT({ op: 'cancel', ...H1 });
    await postT({ op: 'cancel', ...H2 });
    await postT({ op: 'cancel', ...H3 });
    const h1r = await h1s;
    const h2r = await h2s;
    ok(h1r.startsWith('rejected') && h2r.startsWith('rejected'),
      'cancelling the parked rounds tears their sockets down (no reader left)', { h1: h1r, h2: h2r });
    up.mode = 'success';
    if (up.hangResolve) { const hr = up.hangResolve; up.hangResolve = null; hr(); }
  } finally {
    await gwT.stop();
    setTranslateClock(null);
    cacheClear();
    resetTranslateSticky();
    resetMtRecovery();
  }
}

/* ---- lifecycle ------------------------------------------------------------------ */
{
  console.log('lifecycle:');
  ok(gw.running === true, 'running flag');
  const info2 = await gw.start();
  ok(info2.port === info.port, 'start() idempotent');
  await gw.stop();
  ok(gw.running === false, 'stopped');
  let dead = false;
  try { await fetch(base + '/health'); } catch { dead = true; }
  ok(dead, 'socket closed after stop()');
}

/* ---- daemon side of the refresh contract (static wiring) -------------- */
{
  console.log('daemon refresh wiring:');
  const daemon = readFileSync(join(APP_DIR, 'daemon.mjs'), 'utf8');
  ok(/import\s*{[^}]*foldQuotaRound[^}]*classifyQuotaRound/s.test(daemon),
    'daemon folds rounds and classifies them through the data plane');
  ok((daemon.match(/await fetchQuota\(\)/g) || []).length === 1,
    'exactly one fetchQuota call site, so every path shares one round record');
  ok(/refreshRemoteQuota\(true, \{ waitMs:/.test(daemon),
    'a manual refresh joins the in-flight round under one bounded wait');
  ok(/disposition: d,\s*pending:/.test(daemon),
    'the provider reports the round disposition instead of an unconditional success');
  ok(/quotaRound = \{ \.\.\.classifyQuotaRound/.test(daemon),
    'the round record is classified from the merged snapshot, not the raw fetch');
  ok(/sessions, quota: quotaCredSig\(\)/.test(daemon),
    'the local push signature carries the credibility buckets');
  ok(/\|\| credFlip/.test(daemon),
    'a freshness or validity flip wakes the data push without a new timer');
  ok(/function quotaNow\(\)[\s\S]{0,160}if \(t > quotaSerTs\) quotaSerTs = t;/.test(daemon),
    'quota serialization runs on a monotonic clock floor, so a step back cannot revive a snapshot');
  ok(!/quota:\s*withQuotaForecast\(lastQuota\)/.test(daemon),
    'the quota payload is serialized through the dated helper, never the bare cache');
  const payloadFn = daemon.slice(daemon.indexOf('function dataPayloadFor'), daemon.indexOf('function dataPayloadFor') + 1400);
  ok(payloadFn && !/fingerprint|apiKey|jwt/.test(payloadFn),
    'the page payload builder never touches credential material');
}

console.log(`\n${pass} pass, ${fail} fail (fixtures ${keep ? 'kept at ' + root : ''})`);
if (!keep) await rmRf(root);
process.exit(fail ? 1 : 0);
