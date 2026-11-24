// Live visible injection: attach to current page, mount style badge, re-screenshot.
const port = process.argv[2] || '9266';
const shotPath = process.argv[3] || './evidence/badge-screenshot.png';
const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.find(t => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
const send = (m, p = {}) => new Promise((res, rej) => { const i = ++id; pend.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id).res(m.result); pend.delete(m.id); } };
await new Promise(r => ws.onopen = r);
await send('Page.enable');
const r = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
  const s = document.createElement('style'); s.id='zprism-poc-live';
  s.textContent = 'html::after{content:"ZPRISM POC ✓ CDP INJECTED";position:fixed;right:16px;bottom:16px;z-index:2147483647;font:700 13px ui-monospace,monospace;color:#00ff88;background:rgba(0,10,5,.88);padding:8px 12px;border-radius:10px;pointer-events:none;letter-spacing:.06em;box-shadow:0 0 0 1px rgba(0,255,136,.4),0 4px 18px rgba(0,0,0,.5)} html[data-zprism]{outline:2px solid rgba(0,255,136,.25);outline-offset:-2px}';
  document.documentElement.appendChild(s);
  document.documentElement.setAttribute('data-zprism','attached');
  return {styleMounted: true, nodes: document.querySelectorAll('*').length, htmlClass: document.documentElement.className};
})()` });
console.log('INJECT:', JSON.stringify(r.result?.result?.value));
await new Promise(r2 => setTimeout(r2, 800));
const shot = await send('Page.captureScreenshot', { format: 'png' });
const { writeFileSync } = await import('node:fs');
writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
console.log('SCREENSHOT:', shotPath);
ws.close(); process.exit(0);
