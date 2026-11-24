// ZCode Prism PoC: CDP attach + persistent inject + DOM probe + screenshot
// usage: node poc.mjs <port> <screenshot-out>
const port = process.argv[2] || '9266';
const shotPath = process.argv[3] || './evidence/poc-screenshot.png';
const base = `http://127.0.0.1:${port}`;

const list = await (await fetch(`${base}/json/list`)).json();
console.log('TARGETS:', JSON.stringify(list.map(t => ({ type: t.type, title: (t.title||'').slice(0,40), url: (t.url||'').slice(0,90) })), null, 1));

const page = list.find(t => t.type === 'page' && /index\.html/.test(t.url || '')) || list.find(t => t.type === 'page');
if (!page) { console.error('NO PAGE TARGET'); process.exit(2); }

const ws = new WebSocket(page.webSocketDebuggerUrl);
let id = 0; const pend = new Map();
const send = (method, params = {}) => new Promise((res, rej) => {
  const i = ++id; pend.set(i, { res, rej });
  ws.send(JSON.stringify({ id: i, method, params }));
});
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id).res(m.result); pend.delete(m.id); }
};
ws.onerror = err => { console.error('WS ERROR', err.message || err); process.exit(3); };
await new Promise((r, j) => { ws.onopen = r; setTimeout(() => j(new Error('ws open timeout')), 5000); });

await send('Page.enable');
await send('Runtime.enable');

// DOM probe: what does ZCode's UI look like (framework / css vars / class patterns)?
const probe = `(() => {
  const out = {};
  out.title = document.title;
  out.url = location.protocol + '//' + location.pathname.split('/').pop();
  out.nodes = document.querySelectorAll('*').length;
  out.rootChildren = document.getElementById('root') ? document.getElementById('root').children.length : -1;
  out.bodyClass = document.body.className.slice(0, 200);
  const cs = getComputedStyle(document.documentElement);
  const vars = []; for (const name of ['--background','--foreground','--primary','--accent','--sidebar','--radius','--border','--muted']) { const v = cs.getPropertyValue(name).trim(); if (v) vars.push(name + '=' + v); }
  out.cssVars = vars;
  const first = document.querySelector('#root [class]');
  out.sampleClass = first ? String(first.getAttribute('class')).slice(0, 160) : null;
  out.inlineStyleTags = document.querySelectorAll('style').length;
  out.darkOrLight = document.documentElement.className.slice(0, 120);
  return out;
})()`;
const probeRes = await send('Runtime.evaluate', { expression: probe, returnByValue: true });
console.log('PROBE:', JSON.stringify(probeRes.result?.result?.value ?? probeRes, null, 1));

// obsidian-prism 同款注入原语: Page.addScriptToEvaluateOnNewDocument 持久化 + 立即 evaluate 生效
const addRes = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const s=document.createElement('style'); s.id='zprism-poc'; s.textContent='html::after{content:"ZPRISM POC ATTACHED";position:fixed;right:14px;bottom:14px;z-index:2147483647;font:700 12px ui-monospace,monospace;color:#00ff88;background:rgba(0,10,5,.85);padding:6px 10px;border-radius:8px;pointer-events:none;letter-spacing:.08em}'; document.documentElement.appendChild(s); })()` });
console.log('addScriptToEvaluateOnNewDocument identifier:', Boolean(addRes.identifier));

const evalRes = await send('Runtime.evaluate', { expression: `document.documentElement.setAttribute('data-zprism','attached')`, returnByValue: true });
console.log('live eval ok:', evalRes.result?.result?.type === 'undefined');

await new Promise(r => setTimeout(r, 1200));
const shot = await send('Page.captureScreenshot', { format: 'png' });
if (shot?.data) {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
  console.log('SCREENSHOT SAVED:', shotPath);
} else {
  console.log('SCREENSHOT FAILED:', JSON.stringify(shot).slice(0, 200));
}
ws.close();
process.exit(0);
