import { spawn } from 'node:child_process';
import fs from 'node:fs';

const PORT = 9333;
const url = process.argv[2] || 'file:///root/code/midnight-run/index.html';
const shot = process.argv[3] || '/tmp/shot.png';
const waitMs = parseInt(process.argv[4] || '4000');
const script = process.argv[5] || null;

if (typeof WebSocket === 'undefined') {
  console.error('This harness needs a Node build with a global WebSocket (Node >= 22.4).');
  process.exit(1);
}
const chrome = spawn('google-chrome', [
  '--headless=new', '--disable-gpu-sandbox', '--no-sandbox',
  '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader',
  '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion',
  '--run-all-compositor-stages-before-draw', '--disable-gpu-vsync',
  '--remote-debugging-port=' + PORT,
  '--window-size='+(process.env.W||1280)+','+(process.env.H||720), '--hide-scrollbars',
  '--user-data-dir=/tmp/cdpprofile', 'about:blank'
], { stdio: ['ignore', 'pipe', 'pipe'] });
let stderr = '';
chrome.stderr.on('data', d => stderr += d);

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJSON(path) {
  const r = await fetch(`http://127.0.0.1:${PORT}${path}`);
  return r.json();
}
let id = 0;
async function main() {
  let list = null;
  for (let i = 0; i < 60; i++) {
    try { list = await getJSON('/json/list'); break; } catch (e) { await sleep(250); }
  }
  if (!list) { console.log('CHROME FAILED TO START\n' + stderr.slice(-2000)); process.exit(1); }
  const target = list.find(t => t.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  const logs = [];
  let loaded = false;
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method === 'Runtime.consoleAPICalled') {
      logs.push('[' + msg.params.type + '] ' + msg.params.args.map(a => a.value !== undefined ? a.value : (a.description || a.type)).join(' '));
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      logs.push('[EXCEPTION] ' + (d.exception && d.exception.description || d.text) + ' @' + (d.url||'') + ':' + d.lineNumber);
    }
    if (msg.method === 'Log.entryAdded') {
      logs.push('[log:' + msg.params.entry.level + '] ' + msg.params.entry.text);
    }
    if (msg.method === 'Page.loadEventFired') loaded = true;
  };
  const send = (method, params = {}) => new Promise(res => {
    const mid = ++id; pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  await new Promise(r => ws.onopen = r);
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  if (process.env.MOBILE) {
    await send('Emulation.setDeviceMetricsOverride', { width: +(process.env.W||412), height: +(process.env.H||915), deviceScaleFactor: +(process.env.DSF||2.625), mobile: true, screenWidth: +(process.env.W||412), screenHeight: +(process.env.H||915) });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await send('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36' });
  } else {
    await send('Emulation.setDeviceMetricsOverride', { width: +(process.env.W||1280), height: +(process.env.H||720), deviceScaleFactor: 1, mobile: false });
  }
  await send('Page.navigate', { url });
  await sleep(1200);
  if (process.env.HOLD) {
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'w', code: 'KeyW', text: 'w', windowsVirtualKeyCode: 87, nativeVirtualKeyCode: 87 });
  }
  // real user gesture so the AudioContext can start
  const CX=Math.round((+process.env.W||1280)/2), CY=Math.round((+process.env.H||720)*0.56);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: CX, y: CY, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: CX, y: CY, button: 'left', clickCount: 1 });
  await sleep(600);
  await sleep(waitMs);
  if (script) {
    const r = await send('Runtime.evaluate', { expression: script, returnByValue: true, awaitPromise: true });
    console.log('EVAL: ' + JSON.stringify(r.result && r.result.result ? r.result.result.value : r.result));
  }
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: Math.round((+process.env.W||1280)/2), y: Math.round((+process.env.H||720)*0.56), button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: Math.round((+process.env.W||1280)/2), y: Math.round((+process.env.H||720)*0.56), button: 'left', clickCount: 1 });
  if (process.env.HOLD) {
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'w', code: 'KeyW', windowsVirtualKeyCode: 87, nativeVirtualKeyCode: 87 });
  }
  const q = await send('Runtime.evaluate', { expression: 'JSON.stringify((window.__shotQueue||[]).map(s=>s.name))', returnByValue: true });
  let names = [];
  try { names = JSON.parse(q.result.result.value); } catch (e) {}
  if (!names.length) names = ['main'];
  for (let i = 0; i < names.length; i++) {
    const r = await send('Runtime.evaluate', { expression: `(window.__shotQueue&&window.__shotQueue[${i}])?window.__shotQueue[${i}].fn():0`, returnByValue: true, awaitPromise: true });
    const val = r.result && r.result.result && r.result.result.value;
    const base = shot.replace(/\.png$/, '');
    const fname = base + (names.length > 1 ? '_' + names[i] : '') + '.png';
    if (typeof val === 'string' && val.startsWith('data:image/png')) {
      fs.writeFileSync(fname, Buffer.from(val.split(',')[1], 'base64'));
      console.log('shot(canvas):', names[i]);
    } else {
      await sleep(120);
      const shotRes = await send('Page.captureScreenshot', { format: 'png' });
      if (shotRes.result && shotRes.result.data) {
        fs.writeFileSync(fname, Buffer.from(shotRes.result.data, 'base64'));
        console.log('shot(page):', names[i]);
      }
    }
  }
  console.log('--- console (' + logs.length + ') ---');
  console.log(logs.slice(0, 60).join('\n'));
  ws.close();
  chrome.kill('SIGKILL');
  process.exit(0);
}
main().catch(e => { console.error(e); chrome.kill('SIGKILL'); process.exit(1); });
