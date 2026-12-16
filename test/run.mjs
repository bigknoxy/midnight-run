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
import { suite } from './suite.mjs';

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
  const { suite: mobileSuite } = await import('./suite.mjs');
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

// ---------- 4. optional: leaderboard service ----------
if (process.argv.includes('--api')) {
  head('Leaderboard service');
  const api = await import('./api-suite.mjs');
  if (!api.available()) {
    console.log('  \x1b[33mSKIP\x1b[0m leaderboard service (archon CLI not available here)');
  } else {
  let svc = null;
  const restart = async () => {
    if (svc) svc.stop();
    await sleep(600);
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
