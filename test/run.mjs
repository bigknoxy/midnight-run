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
import { suite, mobileSuite, landscapeSuite, shortSuite } from './suite.mjs';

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

// ---------- 3. phone-sized viewport ----------
head('Phone viewport (412x689)');
{
  const phone = await launch({ width: 412, height: 689, mobile: true });
  try {
    for (const t of mobileSuite) {
      try {
        try { await phone.evaluate('localStorage.clear()'); } catch (e) { /* ignore */ }
        phone.clearLogs();
        await phone.goto(GAME_URL, 900);
        await t.run(phone);
        ok(t.name);
      } catch (e) { bad(t.name, e); }
    }
  } finally { await phone.close(); }
}

// ---------- 3b. mobile landscape + short portrait ----------
async function runViewport(label, opts, tests) {
  head(label);
  const page = await launch(opts);
  try {
    for (const t of tests) {
      try {
        try { await page.evaluate('localStorage.clear()'); } catch (e) { /* ignore */ }
        page.clearLogs();
        await page.goto(GAME_URL, 900);
        await t.run(page);
        ok(t.name);
      } catch (e) { bad(t.name, e); }
    }
  } finally { await page.close(); }
}
await runViewport('Phone landscape (844x390)', { width: 844, height: 390, mobile: true }, landscapeSuite);
await runViewport('Short phone portrait (375x560)', { width: 375, height: 560, mobile: true }, shortSuite);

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
