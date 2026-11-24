// Racer: catch the short-lived CDP window, attach to page target, inject persistent script + probe.
// (原版用于抢 2 秒暴毙实例的窗口期;单实例锁坑修复后一般用不上,留作短窗口竞速工具)
// usage: node racer.mjs <port> <out-json>
const port = process.argv[2] || '9266';
const outPath = process.argv[3] || './evidence/racer-result.json';
const base = `http://127.0.0.1:${port}`;
const t0 = Date.now();
const result = { targets: null, attached: false, injected: false, probe: null, error: null, elapsedMs: 0 };

async function poll() {
  while (Date.now() - t0 < 30000) {
    try {
      const r = await fetch(`${base}/json/list`, { signal: AbortSignal.timeout(700) });
      if (r.ok) {
        const list = await r.json();
        result.targets = list.map(t => ({ type: t.type, title: (t.title || '').slice(0, 40), url: (t.url || '').slice(0, 90) }));
        const page = list.find(t => t.type === 'page');
        if (page) return page;
      }
    } catch {}
    await new Promise(r => setTimeout(r, 120));
  }
  return null;
}

const page = await poll();
if (!page) { result.error = 'no page target within 30s'; await finalize(); }
else {
  try {
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0; const pend = new Map();
    const send = (m, p = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id).res(m.result); pend.delete(m.id); } };
    await new Promise((r, j) => { ws.onopen = r; setTimeout(() => j(new Error('ws timeout')), 3000); });
    result.attached = true;
    await send('Page.enable');
    const add = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { document.documentElement.setAttribute('data-zprism','1'); const s=document.createElement('style'); s.id='zprism-poc'; s.textContent='html::after{content:"ZPRISM POC";position:fixed;right:14px;bottom:14px;z-index:2147483647;font:700 12px monospace;color:#00ff88;background:rgba(0,10,5,.85);padding:6px 10px;border-radius:8px;pointer-events:none}'; (document.documentElement||document).appendChild(s); })()` });
    result.injected = Boolean(add.identifier);
    const probe = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => { const cs=getComputedStyle(document.documentElement); const vars={}; for(const n of ['--background','--foreground','--primary','--sidebar','--radius','--border']) {const v=cs.getPropertyValue(n).trim(); if(v) vars[n]=v;} return { title: document.title, ready: document.readyState, nodes: document.querySelectorAll('*').length, rootChildren: document.getElementById('root') ? document.getElementById('root').children.length : -1, bodyClass: document.body.className.slice(0,160), htmlClass: document.documentElement.className.slice(0,120), vars, sampleClass: (document.querySelector('#root [class]')||{}).getAttribute ? String(document.querySelector('#root [class]').getAttribute('class')).slice(0,140) : null }; })()` });
    result.probe = probe.result?.result?.value ?? probe;
  } catch (e) { result.error = String(e.message || e); }
  await finalize();
}

async function finalize() {
  result.elapsedMs = Date.now() - t0;
  const { writeFileSync } = await import('node:fs');
  writeFileSync(outPath, JSON.stringify(result, null, 1));
  console.log(JSON.stringify(result, null, 1));
  process.exit(0);
}
