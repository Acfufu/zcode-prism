// custom-css.mjs — TOCTOU-safe reader & revision-tracked watcher for user
// custom.css (Phase C.2). Pure Node standard library; zero external deps.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';

export const CUSTOM_CSS_MAX_BYTES = 256 * 1024;

function statFingerprint(st) {
  return `${st.dev}:${st.ino}:${st.mtimeMs}:${st.ctimeMs}:${st.size}`;
}

/**
 * Safely read a regular, non-symlink UTF-8 custom.css file up to maxBytes.
 * Uses lstatSync -> open(O_RDONLY|O_NOFOLLOW|O_NONBLOCK) -> fstatSync + post-open
 * lstatSync dev:ino check to guard against symlink/swap TOCTOU races.
 */
export function readCustomCssSafe(filePath, maxBytes = CUSTOM_CSS_MAX_BYTES, lastFingerprint = null) {
  let lst1;
  try {
    lst1 = lstatSync(filePath);
  } catch (e) {
    if (e && e.code === 'ENOENT') {
      return { ok: true, exists: false, unchanged: lastFingerprint === 'missing', fingerprint: 'missing', css: '' };
    }
    return { ok: false, exists: true, reason: 'stat-error', error: e.message || String(e), css: '' };
  }

  if (lst1.isSymbolicLink()) {
    return { ok: false, exists: true, reason: 'symlink', error: 'refusing symlink custom.css', css: '' };
  }
  if (!lst1.isFile()) {
    return { ok: false, exists: true, reason: 'not-file', error: 'custom.css is not a regular file', css: '' };
  }
  if (lst1.size > maxBytes) {
    return {
      ok: false,
      exists: true,
      reason: 'too-large',
      size: lst1.size,
      error: `custom.css exceeds ${maxBytes} bytes (${lst1.size})`,
      css: '',
    };
  }

  const fp1 = statFingerprint(lst1);
  if (lastFingerprint && fp1 === lastFingerprint) {
    return { ok: true, exists: true, unchanged: true, fingerprint: fp1, css: null };
  }

  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0);
  let fd = null;
  try {
    fd = openSync(filePath, flags);
  } catch (e) {
    if (e && e.code === 'ENOENT') {
      return { ok: true, exists: false, unchanged: lastFingerprint === 'missing', fingerprint: 'missing', css: '' };
    }
    if (e && (e.code === 'ELOOP' || e.code === 'EMLINK')) {
      return { ok: false, exists: true, reason: 'symlink', error: 'refusing symlink custom.css (O_NOFOLLOW)', css: '' };
    }
    return { ok: false, exists: true, reason: 'open-error', error: e.message || String(e), css: '' };
  }

  try {
    const fst = fstatSync(fd);
    if (!fst.isFile()) {
      return { ok: false, exists: true, reason: 'not-file', error: 'opened custom.css is not a regular file', css: '' };
    }
    if (fst.size > maxBytes) {
      return {
        ok: false,
        exists: true,
        reason: 'too-large',
        size: fst.size,
        error: `custom.css exceeds ${maxBytes} bytes (${fst.size})`,
        css: '',
      };
    }

    // Post-open lstat dev:ino verification against TOCTOU path swap
    const lst2 = lstatSync(filePath);
    if (lst2.isSymbolicLink() || !lst2.isFile() || lst2.dev !== fst.dev || lst2.ino !== fst.ino) {
      return { ok: false, exists: true, reason: 'toctou-mismatch', error: 'custom.css changed identity during read', css: '' };
    }

    const buf = Buffer.allocUnsafe(Math.min(maxBytes + 1, Math.max(fst.size + 1, 4096)));
    let total = 0;
    while (total <= maxBytes) {
      const n = readSync(fd, buf, total, Math.min(buf.length - total, maxBytes + 1 - total), null);
      if (n <= 0) break;
      total += n;
      if (total > maxBytes) {
        return {
          ok: false,
          exists: true,
          reason: 'too-large',
          size: total,
          error: `custom.css exceeds ${maxBytes} bytes while reading`,
          css: '',
        };
      }
    }

    return {
      ok: true,
      exists: true,
      unchanged: false,
      fingerprint: statFingerprint(fst),
      css: buf.subarray(0, total).toString('utf8'),
    };
  } finally {
    if (fd !== null) {
      try { closeSync(fd); } catch {}
    }
  }
}

export class CustomCssWatcher {
  constructor(filePath, { enabled = false, maxBytes = CUSTOM_CSS_MAX_BYTES, onWarn = null } = {}) {
    this.filePath = filePath;
    this.enabled = Boolean(enabled);
    this.maxBytes = maxBytes;
    this.onWarn = typeof onWarn === 'function' ? onWarn : null;
    this.revision = 0;
    this.css = '';
    this.fingerprint = null;
    this.lastErrorKey = null;
  }

  setEnabled(enabled) {
    const next = Boolean(enabled);
    if (next === this.enabled) return false;
    this.enabled = next;
    this.fingerprint = null;
    this.lastErrorKey = null;
    if (!next) {
      this.css = '';
      this.revision++;
      return true;
    }
    return this.poll();
  }

  snapshot() {
    return {
      enabled: this.enabled,
      revision: this.revision,
      css: this.enabled ? this.css : '',
    };
  }

  poll() {
    if (!this.enabled) {
      if (this.revision === 0) {
        this.revision = 1;
        this.css = '';
        return true;
      }
      return false;
    }

    const res = readCustomCssSafe(this.filePath, this.maxBytes, this.fingerprint);
    if (!res.ok) {
      const errKey = `${res.reason}:${res.error}`;
      if (this.lastErrorKey !== errKey) {
        this.lastErrorKey = errKey;
        if (this.onWarn) this.onWarn(res.error, res);
      }
      this.fingerprint = null;
      if (this.revision === 0 || this.css !== '') {
        this.css = '';
        this.revision++;
        return true;
      }
      return false;
    }

    this.lastErrorKey = null;
    if (res.unchanged && this.revision > 0) return false;
    this.fingerprint = res.fingerprint;
    const nextCss = res.css || '';
    if (this.revision > 0 && nextCss === this.css) return false;
    this.css = nextCss;
    this.revision++;
    return true;
  }
}
