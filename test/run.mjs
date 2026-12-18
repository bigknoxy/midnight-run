#!/usr/bin/env node
/**
 * MIDNIGHT RUN test runner.
 *
 *   node test/run.mjs            # static checks + browser suite
 *   node test/run.mjs --api      # also exercise the leaderboard service
 */
import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { launch } from './harness.mjs';
import { suite, mobileSuite, landscapeSuite, shortSuite, smallSuite } from './suite.mjs';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd().endsWith('/test') ? process.cwd().replace(/\/test$/, '') : process.cwd();
const GAME_URL = 'file://' + ROOT + '/index.html';
let failures = 0, passes = 0;
const t0 = Date.now();

function head(name) { console.log('\n\x1b[36m' + name + '\x1b[0m'); }
function ok(name) { passes++; console.log('  \x1b[32mPASS\x1b[0m ' + name); }
function bad(name, err) { failures++; console.log('  \x1b[31mFAIL\x1b[0m ' + name + '\n        ' + String(err && err.message || err).split('\n').join('\n        ')); }

// ---------- 1. static validation ----------
head('Static validation');
{
  const r = spawnSync('python3', ['tools/validate.py', 'index.html'], { cwd: ROOT, encoding: 'utf-8' });
  if (r.status === 0) ok('index.html parses, is self-contained and exposes its runtime hooks');
  else bad('static validation', (r.stdout || '') + (r.stderr || ''));
}

// ---------- 1b. service unit tests ----------
head('Service unit tests');
{
  const r = spawnSync('python3', ['test/test_serve.py'], { cwd: ROOT, encoding: 'utf-8' });
  if (r.status === 0) ok('serve.py unit tests (merge, WAL trim, save_board refresh, sanitisation, rate limit)');
  else bad('serve.py unit tests', (r.stdout || '') + (r.stderr || ''));
}

// ---------- 2. browser suite ----------
head('Browser suite');
{
  const page = await launch({ width: 1024, height: 576 });
  try {
    for (const t of suite) {
      try {
        // isolate: wipe storage, logs and reload so no test can lean on another
        try { await page.evaluate('localStorage.clear()'); } catch (e) { /* ignore */ }
        page.clearLogs();
        await page.goto(GAME_URL, 900);
        await t.run(page);
        ok(t.name);
      } catch (e) { bad(t.name, e); }
    }
  } finally { await page.close(); }
}

// ---------- 3. viewports (run in parallel) ----------
async function runViewport(label, opts, tests) {
  head(label);
  const page = await launch(opts);
  try {
    for (const t of tests) {
      try {
        try { await page.evaluate('localStorage.clear()'); } catch (e) { /* ignore */ }
        page.clearLogs();
        await page.goto(GAME_URL, 600);
        await t.run(page);
        ok(t.name);
      } catch (e) { bad(t.name, e); }
    }
  } finally { await page.close(); }
}
await Promise.all([
  runViewport('Phone viewport (412x689)', { width: 412, height: 689, mobile: true }, mobileSuite),
  runViewport('Phone landscape (844x390)', { width: 844, height: 390, mobile: true }, landscapeSuite),
  runViewport('Short phone portrait (375x560)', { width: 375, height: 560, mobile: true }, shortSuite),
  runViewport('Small phone (320x568)', { width: 320, height: 568, mobile: true }, smallSuite)
]);

// ---------- 3b. boot with localStorage blocked ----------
head('Boot with localStorage blocked');
{
  const page = await launch({ width: 640, height: 360 });
  try {
    await page.addInitScript("Object.defineProperty(window,'localStorage',{configurable:true,get(){throw new Error('denied');}});");
    await page.goto(GAME_URL, 300);
    const r = await page.evaluate(`(function(){return {ready:window.__ready===true,state:G.state,name:SAVE.name,err:window.__err||null};})()`);
    if (r.ready && r.state === 'menu' && r.name && !r.err) ok('boots with localStorage blocked at startup');
    else bad('boots with localStorage blocked at startup', new Error(JSON.stringify(r)));
  } catch (e) { bad('boots with localStorage blocked at startup', e); }
  finally { await page.close(); }
}

// ---------- 3b2. real browser to HTTP service flow ----------
head('Browser <-> HTTP leaderboard flow');
{
  const freePort = () => new Promise((res, rej) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => res(p)); });
    srv.on('error', rej);
  });
  const port = await freePort();
  const doc = 'leaderboard-test-http';
  const proc = spawnSync('python3', ['-c', 'pass']); // ensure python present
  const { spawn } = await import('node:child_process');
  const svc = spawn('python3', ['serve.py'], {
    cwd: ROOT, detached: true, stdio: 'ignore',
    env: { ...process.env, PORT: String(port), LEADERBOARD_DOC: doc, LEADERBOARD_STORE: 'file', LEADERBOARD_LOG: '0' }
  });
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      try { await fetch(`http://127.0.0.1:${port}/index.html`); up = true; } catch (e) { await sleep(300); }
    }
    if (!up) throw new Error('http service did not start');
    const page = await launch({ width: 1024, height: 576 });
    try {
      await page.goto(`http://127.0.0.1:${port}/index.html`, 600);
      const r = await page.evaluate(`(async function(){
        SAVE.name='HTTPTEST'; persist();
        SAVE.scores=[{name:'HTTPTEST',score:777,dist:77,city:'neo',skin:'noir',ts:1}];
        const refreshed=await refreshLeaderboard();
        const submitted=await submitBest();
        return {refreshed,submitted,ready:LB.ready,entries:LB.entries.length};
      })()`);
      if (r.refreshed && r.submitted && r.ready) {
        await page.goto(`http://127.0.0.1:${port}/index.html`, 500);
        const after = await page.evaluate(`(async function(){await refreshLeaderboard();return LB.entries.some(e=>e.name==='HTTPTEST');})()`);
        if (after) ok('browser refresh -> submit -> reload sees the score over HTTP');
        else bad('browser refresh -> submit -> reload sees the score over HTTP', new Error('score missing after reload'));
      } else bad('browser refresh -> submit -> reload sees the score over HTTP', new Error(JSON.stringify(r)));
    } finally { await page.close(); }
  } catch (e) { bad('browser refresh -> submit -> reload sees the score over HTTP', e); }
  finally {
    try { process.kill(-svc.pid, 'SIGKILL'); } catch (e) { try { svc.kill('SIGKILL'); } catch (e2) {} }
    for (const f of [doc + '.store.json', doc + '.wal.jsonl']) { try { fs.unlinkSync(path.join(ROOT, f)); } catch (e) {} }
  }
}

// ---------- 3c. WebGL unavailable ----------
head('WebGL unavailable');
{
  const page = await launch({ width: 640, height: 360, flags: ['--disable-webgl', '--disable-webgl2', '--disable-3d-apis'] });
  try {
    await page.goto(GAME_URL, 500);
    const r = await page.evaluate(`(function(){
      return {ready:window.__ready===true, boot:document.getElementById('boot').textContent,
              frames:window.__frames||0, err:window.__err||null};
    })()`);
    const errs = page.errors().filter(e => !/favicon|ERR_|WebGL/i.test(e.text));
    if (r.ready && /WEBGL UNAVAILABLE/i.test(r.boot) && r.frames === 0 && !r.err && errs.length === 0) {
      ok('shows a message and halts cleanly when WebGL is unavailable');
    } else {
      bad('shows a message and halts cleanly when WebGL is unavailable', new Error(JSON.stringify({ r, errs })));
    }
  } finally { await page.close(); }
}

// ---------- 3d. performance probe ----------
head('Performance probe');
{
  const r = spawnSync(process.execPath, ['test/perf-probe.mjs', '--quick'], { cwd: ROOT, encoding: 'utf-8', timeout: 180000 });
  const line = (r.stdout || '').trim().split('\n').filter(Boolean).pop() || '';
  if (r.status === 0) ok('performance probe: ' + line);
  else bad('performance probe', (r.stdout || '') + (r.stderr || ''));
}

// ---------- 4. optional: leaderboard service ----------
if (process.argv.includes('--api')) {
  head('Leaderboard service');
  const api = await import('./api-suite.mjs');
  if (!api.available()) {
    console.log('  \x1b[33mSKIP\x1b[0m leaderboard service (archon CLI not available here)');
  } else {
  api.cleanup();
  let svc = null;
  const restart = async () => {
    if (svc) {
      svc.stop();
      // wait until the old listener is really gone before binding the port again
      for (let i = 0; i < 40; i++) {
        try { await fetch('http://127.0.0.1:8099/api/health', { signal: AbortSignal.timeout(300) }); }
        catch (e) { break; }
        await sleep(150);
      }
    }
    await sleep(300);
    svc = await api.startService();
  };
  try {
    svc = await api.startService();
    for (const t of api.apiSuite) {
      try { await t.run({ restart }); ok(t.name); }
      catch (e) { bad(t.name, e); }
    }
  } catch (e) { bad('api suite', e); }
  finally {
    if (svc) svc.stop();
    api.cleanup();
  }
  }
}

console.log('\n' + (failures ? '\x1b[31m' : '\x1b[32m') + passes + ' passed, ' + failures + ' failed\x1b[0m  (' + ((Date.now() - t0) / 1000).toFixed(1) + 's)\n');
process.exit(failures ? 1 : 0);
