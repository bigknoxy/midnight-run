/**
 * Leaderboard service tests.
 *
 * Starts a private instance of the service (its own archon document and
 * port) so the live board is never touched.
 */
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const PORT = 8099;
const BASE = `http://127.0.0.1:${PORT}`;

export function assert(c, m) { if (!c) throw new Error(m || 'assertion failed'); }
export function eq(a, b, m) { if (a !== b) throw new Error(`${m || 'not equal'}: got ${a}, expected ${b}`); }

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(BASE + '/leaderboard.json'); if (r.ok) return true; } catch (e) { /* not up */ }
    await sleep(300);
  }
  throw new Error('leaderboard service did not start');
}

export function available() {
  const r = spawnSync('archon', ['state', 'list'], { encoding: 'utf-8' });
  return r.status === 0;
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
    }
  },
  {
    name: 'accepts a score and returns the updated board',
    async run() {
      const res = await fetch(BASE + '/api/leaderboard', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'TESTPILOT', score: 4321, dist: 3210, city: 'neo', skin: 'noir' })
      });
      eq(res.status, 200, 'status');
      const j = await res.json();
      assert(j.ok === true, 'not accepted');
      assert(j.entries.some(e => e.name === 'TESTPILOT' && e.score === 4321), 'score not stored');
      const again = await (await fetch(BASE + '/leaderboard.json')).json();
      assert(again.entries.some(e => e.name === 'TESTPILOT'), 'score missing from the board');
    }
  },
  {
    name: 'rejects malformed submissions',
    async run() {
      const bad = await fetch(BASE + '/api/leaderboard', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: 'not json'
      });
      eq(bad.status, 400, 'garbage body');
      const neg = await fetch(BASE + '/api/leaderboard', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ score: -5 })
      });
      eq(neg.status, 400, 'negative score');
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
    name: 'concurrent posts do not lose a score',
    async run() {
      const names = ['RACEONE', 'RACETWO', 'RACETHREE'];
      const results = await Promise.all(names.map((n, i) =>
        fetch(BASE + '/api/leaderboard', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: n, score: 100 + i, dist: 10 })
        }).then(r => r.json())));
      for (const r of results) assert(r && r.ok, 'a concurrent post was rejected');
      // give the background writer a moment, then read the board back
      let board = { entries: [] };
      for (let i = 0; i < 40; i++) {
        board = await (await fetch(BASE + '/leaderboard.json')).json();
        if (names.every(n => board.entries.some(e => e.name === n))) break;
        await sleep(500);
      }
      for (const n of names) {
        assert(board.entries.some(e => e.name === n), 'a concurrent score was lost: ' + n);
      }
    }
  },
  {
    name: 'a post before any read still keeps the stored board',
    async run(ctx) {
      const ctx_restart = ctx.restart;
      const seed = 'PRESEED';
      await fetch(BASE + '/api/leaderboard', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: seed, score: 777, dist: 77 })
      });
      // wait for the writer so the store really holds it
      for (let i = 0; i < 40; i++) {
        const b = await (await fetch(BASE + '/leaderboard.json')).json();
        if (b.entries.some(e => e.name === seed)) break;
        await sleep(500);
      }
      await ctx_restart();
      const after = await (await fetch(BASE + '/leaderboard.json')).json();
      assert(after.entries.some(e => e.name === seed), 'the stored board was wiped');
    }
  },
  {
    name: 'the score survives a service restart (archon backed)',
    async run(ctx) {
      const before = await (await fetch(BASE + '/leaderboard.json')).json();
      assert(before.entries.length >= 1, 'nothing stored');
      const entries = before.entries.length;
      await ctx.restart();
      // the service loads the board from archon on first use: poll until it is there
      let after = { entries: [] };
      for (let i = 0; i < 40; i++) {
        after = await (await fetch(BASE + '/leaderboard.json')).json();
        if (after.entries.length) break;
        await sleep(400);
      }
      eq(after.entries.length, entries, 'entries did not survive the restart');
    }
  }
];

export async function startService() {
  const proc = spawn('python3', ['serve.py'], {
    cwd: process.cwd(), env: { ...process.env, PORT: String(PORT), LEADERBOARD_DOC: 'leaderboard-test' },
    stdio: 'ignore'
  });
  await waitForServer();
  return {
    stop() { try { proc.kill('SIGKILL'); } catch (e) { /* ignore */ } }
  };
}

export function cleanup() {
  spawnSync('archon', ['state', 'delete', 'leaderboard-test'], { cwd: process.cwd(), stdio: 'ignore' });
}
