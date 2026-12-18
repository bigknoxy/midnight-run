/**
 * Reusable headless-Chrome harness (DevTools Protocol).
 *
 * Used by the test suite and by the interactive cdp.mjs CLI.
 * Requires Node >= 22.4 (global WebSocket) and a `google-chrome` binary.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';

export const CHROME_FLAGS = [
  '--headless=new', '--disable-gpu-sandbox', '--no-sandbox',
  '--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader',
  '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion',
  '--run-all-compositor-stages-before-draw', '--disable-gpu-vsync'
];

let launchCounter = 0;
export async function launch({ width = 1024, height = 576, mobile = false, port, flags = [] } = {}) {
  if (typeof WebSocket === 'undefined') {
    throw new Error('global WebSocket is required (Node >= 22.4)');
  }
  port = port || (9400 + ((process.pid + launchCounter++) % 400));
  const profile = `/tmp/cdp-profile-${process.pid}-${Date.now()}`;
  const chrome = spawn('google-chrome', [
    ...CHROME_FLAGS, ...flags,
    `--remote-debugging-port=${port}`,
    `--window-size=${width},${height}`,
    `--user-data-dir=${profile}`,
    'about:blank'
  ], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });

  let stderr = '';
  chrome.stderr.on('data', d => { stderr += d; });

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let list = null;
  for (let i = 0; i < 160; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      list = await r.json();
      if (list && list.length) break;
    } catch (e) { /* not up yet */ }
    await sleep(250);
  }
  if (!list || !list.length) {
    try { process.kill(-chrome.pid, 'SIGKILL'); } catch (e) { try { chrome.kill('SIGKILL'); } catch (e2) { /* ignore */ } }
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    throw new Error('chrome did not start\n' + stderr.slice(-1500));
  }

  const target = list.find(t => t.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  const logs = [];
  let id = 0;

  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method === 'Runtime.consoleAPICalled') {
      logs.push({ type: msg.params.type, text: msg.params.args.map(a => a.value !== undefined ? a.value : (a.description || a.type)).join(' ') });
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      logs.push({ type: 'exception', text: (d.exception && d.exception.description) || d.text });
    }
    if (msg.method === 'Log.entryAdded') {
      logs.push({ type: 'log:' + msg.params.entry.level, text: msg.params.entry.text });
    }
  };
  const send = (method, params = {}, timeoutMs = 45000) => new Promise((res, rej) => {
    const mid = ++id;
    const timer = setTimeout(() => {
      if (pending.has(mid)) { pending.delete(mid); rej(new Error('CDP timeout: ' + method)); }
    }, timeoutMs);
    pending.set(mid, (msg) => { clearTimeout(timer); res(msg); });
    try { ws.send(JSON.stringify({ id: mid, method, params })); }
    catch (e) { clearTimeout(timer); pending.delete(mid); rej(e); }
  });

  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  if (mobile) {
    await send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: 2.625, mobile: true, screenWidth: width, screenHeight: height
    });
    await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  } else {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  }

  const api = {
    logs,
    clearLogs() { logs.length = 0; },
    async addInitScript(source) { await send('Page.addScriptToEvaluateOnNewDocument', { source }); },
    errors: () => logs.filter(l => l.type === 'exception' || l.type === 'error' || l.type === 'log:error'),
    async waitFor(expression, timeoutMs = 15000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        try {
          const v = await api.evaluate('!!(' + expression + ')');
          if (v) return true;
        } catch (e) { /* page still navigating */ }
        await sleep(120);
      }
      throw new Error('timed out waiting for: ' + expression);
    },
    async goto(url, waitMs = 3000) {
      // bust the cache so every navigation is a genuinely fresh document
      const sep = url.indexOf('?') >= 0 ? '&' : '?';
      const marker = 'r=' + Date.now();
      // mark the current document so we can tell the new one apart
      await api.evaluate('window.__stale=1').catch(() => {});
      await send('Page.navigate', { url: url + sep + marker });
      // wait until we are definitely on the NEW document, not the outgoing one
      await api.waitFor(
        '!window.__stale && location.href.indexOf(' + JSON.stringify(marker) + ') >= 0' +
        ' && document.readyState === "complete" && window.__ready === true', 60000);
      await sleep(waitMs);
    },
    async evaluate(expression) {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, 30000);
      if (r.result && r.result.exceptionDetails) {
        const d = r.result.exceptionDetails;
        throw new Error('page exception: ' + ((d.exception && d.exception.description) || d.text));
      }
      return r.result && r.result.result ? r.result.result.value : undefined;
    },
    async key(code, down) {
      const map = {
        KeyW: ['w', 87], KeyA: ['a', 65], KeyS: ['s', 83], KeyD: ['d', 68], Space: [' ', 32],
        KeyP: ['p', 80], KeyR: ['r', 82], KeyC: ['c', 67], KeyM: ['m', 77],
        Enter: ['Enter', 13], Escape: ['Escape', 27],
        ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39]
      };
      let k, code_;
      if (map[code]) { [k, code_] = map[code]; }
      else if (/^Key[A-Z]$/.test(code)) { k = code.slice(3).toLowerCase(); code_ = code.charCodeAt(3); }
      else if (/^Digit[0-9]$/.test(code)) { k = code.slice(5); code_ = code.charCodeAt(5); }
      else { k = code; code_ = 0; }
      await send('Input.dispatchKeyEvent', {
        type: down ? 'keyDown' : 'keyUp', key: k, code, windowsVirtualKeyCode: code_, nativeVirtualKeyCode: code_
      });
    },
    async clickAt(x, y) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      await sleep(60);
    },
    async clickEl(selector) {
      const box = await api.evaluate(`(function(){
        const e=document.querySelector(${JSON.stringify(selector)});
        if(!e)return null;
        const r=e.getBoundingClientRect();
        if(r.width<=0||r.height<=0)return null;
        return {x:r.left+r.width/2,y:r.top+r.height/2};
      })()`);
      if (!box) throw new Error('element not clickable: ' + selector);
      await api.clickAt(box.x, box.y);
      return box;
    },
    async shot(path) {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      if (r.result && r.result.data) fs.writeFileSync(path, Buffer.from(r.result.data, 'base64'));
      return path;
    },
    async close() {
      try { ws.close(); } catch (e) { /* ignore */ }
      // kill the whole process group: chrome leaves renderer/GPU children behind
      try { process.kill(-chrome.pid, 'SIGKILL'); } catch (e) { try { chrome.kill('SIGKILL'); } catch (e2) { /* ignore */ } }
      await sleep(150);
      try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    }
  };
  return api;
}
