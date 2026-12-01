// cdp.mjs — minimal Chromium DevTools Protocol client (stdlib only).
// Covers what the prism daemon needs: target discovery, page attach,
// one-shot evaluation, persistent script registration, screenshots.
// Loopback-only by construction: callers point this at 127.0.0.1 ports
// discovered from DevToolsActivePort.
// Node >=21 exposes a global WebSocket (undici). Require it.
const WSImpl = globalThis.WebSocket;
if (!WSImpl) throw new Error('global WebSocket missing; need Node >= 21');

export class CdpClient {
  constructor(wsUrl, { timeoutMs = 8000 } = {}) {
    this.wsUrl = wsUrl;
    this.timeoutMs = timeoutMs;
    this._id = 0;
    this._pending = new Map();
    this._events = new Map();
    this._closeListeners = [];
    this._closed = false;
  }

  on(method, fn) {
    if (!this._events.has(method)) this._events.set(method, new Set());
    this._events.get(method).add(fn);
    return () => this._events.get(method)?.delete(fn);
  }

  onClose(fn) {
    this._closeListeners.push(fn);
  }

  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WSImpl(this.wsUrl);
      this.ws = ws;
      const timer = setTimeout(() => {
        try { ws.close(); } catch {}
        reject(new Error(`ws connect timeout: ${this.wsUrl}`));
      }, this.timeoutMs);
      ws.onerror = (err) => {
        clearTimeout(timer);
        reject(new Error(`ws error: ${err?.message || err?.type || 'unknown'}`));
      };
      ws.onopen = () => {
        clearTimeout(timer);
        resolve(this);
      };
      ws.onmessage = (e) => {
        let msg;
        try { msg = JSON.parse(e.data); } catch { return; }
        if (msg.id && this._pending.has(msg.id)) {
          const { resolve: res } = this._pending.get(msg.id);
          this._pending.delete(msg.id);
          res(msg);
        } else if (msg.method && this._events.has(msg.method)) {
          for (const fn of this._events.get(msg.method)) {
            try { fn(msg.params); } catch {}
          }
        }
      };
      ws.onclose = () => {
        this._closed = true;
        for (const { resolve: res } of this._pending.values()) res({ error: { message: 'ws closed' } });
        this._pending.clear();
        for (const fn of this._closeListeners) {
          try { fn(); } catch {}
        }
      };
    });
  }

  send(method, params = {}) {
    if (this._closed) return Promise.resolve({ error: { message: 'ws closed' } });
    return new Promise((resolve, reject) => {
      const id = ++this._id;
      const timer = setTimeout(() => {
        this._pending.delete(id);
        reject(new Error(`cdp timeout: ${method}`));
      }, this.timeoutMs);
      this._pending.set(id, {
        resolve: (msg) => { clearTimeout(timer); resolve(msg); },
      });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this._pending.delete(id);
        reject(err);
      }
    });
  }

  /** Evaluate an expression in the page, returning the JSON value if any.
   * Page exceptions surface as { error } with the real message — .text alone
   * is always the useless word "Uncaught"; the meat is in .exception.description. */
  async evalJson(expression) {
    const msg = await this.send('Runtime.evaluate', { expression, returnByValue: true });
    if (msg?.error) return { error: msg.error.message };
    const r = msg?.result;
    if (r?.exceptionDetails) {
      const d = r.exceptionDetails;
      return { error: String(d.exception?.description || d.text || 'page exception').slice(0, 500) };
    }
    // r.result.value is the payload; response envelope is msg.result.result
    const value = r?.result?.value;
    return { value };
  }

  /** Register a script that re-runs on every new document of this target. */
  async addScriptOnNewDocument(source) {
    await this.send('Page.enable').catch(() => {});
    const msg = await this.send('Page.addScriptToEvaluateOnNewDocument', { source });
    return msg?.result?.identifier || null;
  }

  async screenshot(path) {
    const msg = await this.send('Page.captureScreenshot', { format: 'png' });
    const data = msg?.result?.data;
    if (!data) return null;
    const { writeFileSync } = await import('node:fs');
    writeFileSync(path, Buffer.from(data, 'base64'));
    return path;
  }

  close() {
    this._closed = true;
    try { this.ws?.close(); } catch {}
  }
}

/** List CDP targets on a loopback port. Returns [] when unreachable. */
export async function listTargets(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return [];
    return await res.json();
  } catch {
    return [];
  }
}

/** True when a port serves a live DevTools endpoint. Callers deciding a
 * relaunch pass a longer timeout — a busy endpoint is alive, not absent. */
export async function isCdpAlive(port, timeoutMs = 2000) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Fetch the browser-level DevTools WebSocket URL for target discovery. */
export async function getBrowserWsUrl(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return null;
    const info = await res.json();
    return typeof info?.webSocketDebuggerUrl === 'string' ? info.webSocketDebuggerUrl : null;
  } catch {
    return null;
  }
}

/**
 * True when a renderer index.html URL represents a main workspace window
 * rather than an auxiliary dialog (e.g. ?windowKind=update-status) that
 * reuses the same index.html bundle.
 */
export function isMainRendererUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !/app\.asar\/out\/renderer\/index\.html/i.test(rawUrl)) return false;
  try {
    const u = new URL(rawUrl);
    const kind = (u.searchParams.get('windowKind') || '').trim().toLowerCase();
    if (kind && kind !== 'main' && kind !== 'workspace') return false;
    if (/^#\/?update-status\b/i.test(u.hash || '')) return false;
  } catch {
    if (/[?&]windowKind=(?!main(?:&|$)|workspace(?:&|$))[^&#]+/i.test(rawUrl)) return false;
  }
  return true;
}

/**
 * Find the app's main renderer page targets.
 * They look like file://.../app.asar/out/renderer/index.html?...
 * Auxiliary windows (such as ?windowKind=update-status) are excluded.
 */
export function mainRendererPages(targets) {
  return targets.filter(
    (t) => t.type === 'page' && isMainRendererUrl(t.url || ''),
  );
}

/**
 * Find auxiliary ZCode renderer pages (e.g. ?windowKind=update-status) that
 * reuse out/renderer/index.html so stale injections can be unmounted.
 */
export function auxiliaryRendererPages(targets) {
  return targets.filter(
    (t) =>
      t.type === 'page' &&
      /app\.asar\/out\/renderer\/index\.html/i.test(t.url || '') &&
      !isMainRendererUrl(t.url || ''),
  );
}

/**
 * Find ZCode's isolated plugin/MCP/Gen-UI sandbox iframe targets.
 * Restricts strictly to zcode-sandbox://plugin-<64hex>/instance/<id>/... so
 * browser-webview, external pages, and nested third-party frames are untouched.
 */
export function sandboxIframeTargets(targets) {
  return targets.filter(
    (t) =>
      t.type === 'iframe' &&
      Boolean(t.webSocketDebuggerUrl) &&
      /^zcode-sandbox:\/\/plugin-[a-f0-9]{64}\/instance\/[^/]+\//i.test(t.url || ''),
  );
}
