/**
 * Leaderboard service tests.
 *
 * Starts a private instance of the service (its own archon document, journal
 * and port) so the live board is never touched.
 */
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import fs from 'node:fs';
import path from 'node:path';

const PORT = 8099;
const BASE = `http://127.0.0.1:${PORT}`;
const ROOT = process.cwd().endsWith('/test') ? process.cwd().replace(/\/test$/, '') : process.cwd();
const TEST_WAL = path.join(ROOT, 'leaderboard-test.wal.jsonl');

export function assert(c, m) { if (!c) throw new Error(m || 'assertion failed'); }
export function eq(a, b, m) { if (a !== b) throw new Error(`${m || 'not equal'}: got ${a}, expected ${b}`); }

async function waitForServer(port = PORT) {
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 80; i++) {
    // poll a static route: this must NOT touch load_board(), so a test can POST
    // before any board read happens on the freshly restarted service
    try { const r = await fetch(base + '/index.html'); if (r.ok) return true; } catch (e) { /* not up */ }
    await sleep(300);
  }
  throw new Error('leaderboard service did not start on ' + port);
}

async function getBoard() {
  return (await fetch(BASE + '/leaderboard.json')).json();
}

async function waitFor(pred, tries = 60, ms = 500) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    last = await pred();
    if (last) return last;
    await sleep(ms);
  }
  return last;
}

/** Wait until the journal has been trimmed: only then is the score in archon. */
async function waitForWalEmpty(tries = 60) {
  for (let i = 0; i < tries; i++) {
    let txt = '';
    try { txt = fs.readFileSync(TEST_WAL, 'utf-8'); } catch (e) { /* no journal yet */ }
    if (!txt.trim()) return true;
    await sleep(500);
  }
  return false;
}

function post(body) {
  return fetch(BASE + '/api/leaderboard', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  });
}

export function available() {
  return spawnSync('python3', ['--version']).status === 0;
}

export const apiSuite = [
  {
    name: 'serves a leaderboard document with the write endpoint',
    async run() {
      const r = await fetch(BASE + '/leaderboard.json');
      eq(r.status, 200, 'status');
      const j = await r.json();
      assert(Array.isArray(j.entries), 'entries is not an array');
      assert(typeof j.endpoint === 'string', 'endpoint missing');
      assert(r.headers.get('access-control-allow-origin') === '*', 'CORS header missing');
      const h = await fetch(BASE + '/api/health');
      eq(h.status, 200, 'health status');
      const hj = await h.json();
      assert(hj.ok === true && hj.doc === 'leaderboard-test', 'health payload wrong: ' + JSON.stringify(hj));
    }
  },
  {
    name: 'accepts a score and returns the updated board',
    async run() {
      const res = await post({ name: 'TESTPILOT', score: 4321, dist: 3210, city: 'neo', skin: 'noir' });
      eq(res.status, 200, 'status');
      const j = await res.json();
      assert(j.ok === true, 'not accepted');
      assert(j.entries.some(e => e.name === 'TESTPILOT' && e.score === 4321), 'score not stored');
      const again = await getBoard();
      assert(again.entries.some(e => e.name === 'TESTPILOT'), 'score missing from the board');
    }
  },
  {
    name: 'rejects malformed submissions',
    async run() {
      const bad = await post('not json');
      eq(bad.status, 400, 'garbage body');
      const neg = await post({ score: -5 });
      eq(neg.status, 400, 'negative score');
      const boolScore = await post({ name: 'BOOL', score: true });
      eq(boolScore.status, 400, 'boolean score');
      const huge = await post('{"name":"X","pad":"' + 'a'.repeat(5000) + '"}');
      eq(huge.status, 413, 'oversized body');
      const empty = await post('');
      eq(empty.status, 400, 'empty body');
    }
  },
  {
    name: 'sanitises user fields and collapses duplicate rows',
    async run() {
      const r = await post({ name: '  bob!@#  ', score: 55, dist: 12, city: 'evil', skin: null });
      eq(r.status, 200, 'sanitised post status');
      const nul = await post({ name: null, score: 10, dist: 1 });
      eq(nul.status, 200, 'null-name post status');
      // same (name, score) twice must stay a single row
      await post({ name: 'DUP', score: 42, dist: 1 });
      await post({ name: 'DUP', score: 42, dist: 1 });
      const board = await waitFor(async () => {
        const b = await getBoard();
        const hasBob = b.entries.some(e => e.name === 'BOB');
        const hasAnon = b.entries.some(e => e.name === 'ANON' && e.score === 10);
        const dup = b.entries.filter(e => e.name === 'DUP' && e.score === 42).length;
        return (hasBob && hasAnon && dup === 1) ? b : null;
      });
      assert(board, 'sanitised entries did not land on the board');
      const bob = board.entries.find(e => e.name === 'BOB');
      eq(bob.city, '', 'unknown city was kept');
      eq(bob.skin, '', 'unknown skin was kept');
      assert(!board.entries.some(e => e.name.includes('<') || e.name.includes('!')), 'unsanitised name stored');
    }
  },
  {
    name: 'stores valid daily tags and clears invalid ones',
    async run() {
      const today = new Date().toISOString().slice(0, 10);
      const a = await (await post({ name: 'DAILYOK', score: 10, dist: 10, daily: today })).json();
      const b = await (await post({ name: 'DAILYBAD', score: 11, dist: 10, daily: 'not-a-day' })).json();
      const c = await (await post({ name: 'DAILYFUTURE', score: 12, dist: 10, daily: '2099-99-99' })).json();
      assert(a.ok && b.ok, 'daily posts should be accepted');
      const board = await waitFor(async () => {
        const brd = await getBoard();
        return (brd.entries.some(e => e.name === 'DAILYOK') && brd.entries.some(e => e.name === 'DAILYBAD')) ? brd : null;
      });
      assert(board, 'daily entries did not land on the board');
      const ok = board.entries.find(e => e.name === 'DAILYOK');
      const bad = board.entries.find(e => e.name === 'DAILYBAD');
      eq(ok.daily, today, 'valid daily tag not stored');
      assert(!bad.daily, 'invalid daily tag was kept: ' + bad.daily);
      assert(c.ok, 'future daily post should be sanitised not rejected');
      const future = board.entries.find(e => e.name === 'DAILYFUTURE');
      assert(future && !future.daily, 'future daily tag was kept: ' + (future && future.daily));
    }
  },
  {
    name: 'answers a CORS preflight without a body',
    async run() {
      const r = await fetch(BASE + '/api/leaderboard', { method: 'OPTIONS' });
      eq(r.status, 204, 'preflight status');
      eq(r.headers.get('access-control-allow-origin'), '*', 'preflight origin');
      assert((r.headers.get('access-control-allow-methods') || '').includes('POST'), 'POST not allowed');
      const body = await r.text();
      eq(body, '', 'a 204 must not carry a body');
    }
  },
  {
    name: 'serves only allowlisted static files',
    async run() {
      for (const p of ['/serve.py', '/.git/HEAD', '/leaderboard.wal.jsonl', '/TUNNEL_URL.txt', '/test/run.mjs']) {
        const r = await fetch(BASE + p);
        eq(r.status, 404, 'should not serve ' + p);
      }
      for (const p of ['/index.html', '/game.html', '/landing.html']) {
        const r = await fetch(BASE + p);
        eq(r.status, 200, 'should serve ' + p);
        assert((await r.text()).includes('<html'), p + ' is not html');
      }
    }
  },
  {
    name: 'concurrent posts do not lose a score and survive a restart from archon',
    async run(ctx) {
      const names = ['RACEONE', 'RACETWO', 'RACETHREE'];
      const results = await Promise.all(names.map((n, i) =>
        post({ name: n, score: 100 + i, dist: 10 }).then(r => r.json())));
      for (const r of results) assert(r && r.ok, 'a concurrent post was rejected');
      const board = await waitFor(async () => {
        const b = await getBoard();
        return names.every(n => b.entries.some(e => e.name === n)) ? b : null;
      });
      assert(board, 'a concurrent score was lost');
      assert(await waitForWalEmpty(), 'journal was never trimmed into archon');
      // prove the scores survive from archon alone: remove the journal, then restart
      try { fs.unlinkSync(TEST_WAL); } catch (e) { /* already gone */ }
      await ctx.restart();
      const after = await waitFor(async () => {
        const b = await getBoard();
        return names.every(n => b.entries.some(e => e.name === n)) ? b : null;
      });
      assert(after, 'a concurrent score did not survive a restart from archon');
    }
  },
  {
    name: 'a post before any read still keeps the stored board',
    async run(ctx) {
      const seed = 'PRESEED';
      await post({ name: seed, score: 777, dist: 77 });
      await waitFor(async () => {
        const b = await getBoard();
        return b.entries.some(e => e.name === seed);
      });
      assert(await waitForWalEmpty(), 'seed was never persisted to archon');
      try { fs.unlinkSync(TEST_WAL); } catch (e) { /* already gone */ }
      await ctx.restart();
      // POST first, before any GET on the freshly restarted service
      const posted = await post({ name: 'AFTERRESTART', score: 778, dist: 78 });
      eq(posted.status, 200, 'post-before-read status');
      const after = await getBoard();
      assert(after.entries.some(e => e.name === seed), 'the stored board was wiped');
      assert(after.entries.some(e => e.name === 'AFTERRESTART'), 'the new post was not kept');
    }
  },
  {
    name: 'rejects implausible scores and makes submission_id idempotent',
    async run() {
      for (const b of [{ name: 'BIG', score: 999999999, dist: 1 },
                       { name: 'FAR', score: 10, dist: 99999999 },
                       { name: 'RATIO', score: 50000, dist: 10 }]) {
        eq((await post(b)).status, 400, 'implausible score accepted: ' + b.name);
      }
      const sid = 'sub-' + Date.now();
      const [a, b] = await Promise.all([
        post({ name: 'IDEMP', score: 10, dist: 10, submission_id: sid }).then(r => r.json()),
        post({ name: 'IDEMP', score: 20, dist: 20, submission_id: sid }).then(r => r.json())
      ]);
      assert(a.ok && b.ok, 'idempotent posts should both return ok');
      const board = await getBoard();
      const rows = board.entries.filter(e => e.name === 'IDEMP');
      eq(rows.length, 1, 'concurrent duplicate submission_id created extra rows');
      assert(rows[0].score === 10 || rows[0].score === 20, 'stored score wrong');
    }
  },
  {
    name: 'rate limit returns 429 and recovers after the window',
    async run() {
      const port = 8097;
      const base = `http://127.0.0.1:${port}`;
      const doc = 'leaderboard-test-rate';
      const svc = spawnService({ port, doc,
        extraEnv: { LEADERBOARD_RATE_LIMIT_MAX: '2', LEADERBOARD_RATE_LIMIT_WINDOW: '5', LEADERBOARD_LOG: '0' } });
      try {
        await waitForServer(port);
        // warm the board cache first so the rate-limit window isn't spent on Archon I/O
        await fetch(base + '/leaderboard.json');
        const postRate = (score) => fetch(base + '/api/leaderboard', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'RATE', score, dist: 10 })
        });
        eq((await postRate(10)).status, 200, 'first post in window');
        eq((await postRate(11)).status, 200, 'second post in window');
        eq((await postRate(12)).status, 429, 'third post should be rate limited');
        await sleep(5200);
        eq((await postRate(13)).status, 200, 'post after window should pass');
      } finally {
        svc.stop();
        cleanupDoc(doc);
      }
    }
  },
  {
    name: 'the score survives a service restart (archon backed)',
    async run(ctx) {
      const before = await getBoard();
      assert(before.entries.length >= 1, 'nothing stored');
      const entries = before.entries.length;
      assert(await waitForWalEmpty(), 'board was not persisted to archon before restart');
      try { fs.unlinkSync(TEST_WAL); } catch (e) { /* already gone */ }
      await ctx.restart();
      const after = await waitFor(async () => {
        const b = await getBoard();
        return b.entries.length ? b : null;
      });
      assert(after, 'the board did not load after restart');
      eq(after.entries.length, entries, 'entries did not survive the restart');
    }
  }
];

function spawnService({ port = PORT, doc = 'leaderboard-test', extraEnv = {} } = {}) {
  const proc = spawn('python3', ['serve.py'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), LEADERBOARD_DOC: doc, LEADERBOARD_STORE: 'file', ...extraEnv },
    stdio: 'ignore', detached: true
  });
  return {
    stop() {
      // kill the whole process group so orphaned `archon state put` children
      // cannot race with the next service instance
      try { process.kill(-proc.pid, 'SIGKILL'); }
      catch (e) { try { proc.kill('SIGKILL'); } catch (e2) { /* ignore */ } }
    }
  };
}

export async function startService(opts = {}) {
  const svc = spawnService(opts);
  await waitForServer(opts.port || PORT);
  return { stop() { svc.stop(); } };
}

function cleanupDoc(doc) {
  spawnSync('archon', ['state', 'delete', doc], { cwd: ROOT, stdio: 'ignore' });
  for (const f of [doc + '.wal.jsonl', doc + '.store.json']) {
    try { fs.unlinkSync(path.join(ROOT, f)); } catch (e) { /* ignore */ }
  }
  try {
    for (const f of fs.readdirSync(ROOT)) {
      if (f.startsWith(doc + '.store.json.') && f.endsWith('.tmp')) fs.unlinkSync(path.join(ROOT, f));
    }
  } catch (e) { /* ignore */ }
}

export function cleanup() {
  cleanupDoc('leaderboard-test');
}
