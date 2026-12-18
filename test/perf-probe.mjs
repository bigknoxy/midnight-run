#!/usr/bin/env node
/**
 * Repeatable headless performance probe.
 *
 *   node test/perf-probe.mjs            # desktop + phone (~5s each)
 *   node test/perf-probe.mjs --quick    # desktop only, ~3s (used by run.mjs)
 *
 * Reports rAF FPS (software renderer), steady-state script/render CPU per frame,
 * chunk-crossing rebuild spike, adaptive resolution scale and WebGL errors.
 */
import { launch } from './harness.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GAME = 'file://' + ROOT + '/index.html';

export async function probe(label, opts, ms = 5000) {
  const page = await launch(opts);
  try {
    await page.goto(GAME, 400);
    const r = await page.evaluate(`(async function(){
      window.__start(); window.__key('KeyW', true);
      update(1/60); render(1/60);
      const t0 = performance.now();
      let frames = 0, last = performance.now();
      const times = [];
      await new Promise(resolve => {
        function tick(now) {
          G.traffic.length = 0;                 // never let traffic crash the probe
          frames++;
          times.push(now - last); last = now;
          if (frames % 60 === 0) window.__key('Space', (frames / 60) % 2 === 0);
          if (now - t0 < ${ms}) requestAnimationFrame(tick); else resolve();
        }
        requestAnimationFrame(tick);
      });
      window.__key('KeyW', false); window.__key('Space', false);
      // steady-state CPU + command submission budget
      const s0 = performance.now();
      for (let i = 0; i < 20; i++) { G.traffic.length = 0; update(1/60); render(1/60); updateHUD(1/60); }
      const scriptMs = (performance.now() - s0) / 20;
      // chunk-crossing rebuild spike
      let chunkMsMax = 0;
      for (let i = 0; i < 5; i++) {
        const t = performance.now();
        G.car.z += CHUNK + 6; G.traffic.length = 0;
        update(1/60); render(1/60);
        chunkMsMax = Math.max(chunkMsMax, performance.now() - t);
      }
      times.sort((a, b) => a - b);
      const avgMs = times.reduce((a, b) => a + b, 0) / Math.max(1, times.length);
      const glError = (typeof gl !== 'undefined' && gl.getError) ? gl.getError() : 0;
      return {
        frames, avgMs: +avgMs.toFixed(1), avgFps: +(1000 / Math.max(0.001, avgMs)).toFixed(2),
        p95Ms: +(times[Math.floor(times.length * 0.95)] || 0).toFixed(1),
        scriptMsPerFrame: +scriptMs.toFixed(1), chunkMsMax: +chunkMsMax.toFixed(1),
        resScale: +resScale.toFixed(2), canvas: canvas.width + 'x' + canvas.height,
        particles: G.particles.length, glError, err: window.__err || null
      };
    })()`);
    const errs = page.errors().filter(e => !/favicon|ERR_/.test(e.text)).map(e => e.text);
    return { label, ...r, errs };
  } finally {
    await page.close();
  }
}

async function main() {
  const quick = process.argv.includes('--quick');
  const specs = quick
    ? [['desktop', { width: 640, height: 360 }, 3000]]
    : [['desktop', { width: 640, height: 360 }, 5000],
       ['phone', { width: 412, height: 689, mobile: true }, 4000]];
  let bad = false;
  for (const [label, opts, ms] of specs) {
    const r = await probe(label, opts, ms);
    console.log(JSON.stringify(r));
    if (r.frames < 1 || r.avgFps < 0.10 || r.scriptMsPerFrame > 25 ||
        r.chunkMsMax > 350 || r.glError !== 0 || r.err || r.errs.length) bad = true;
  }
  if (bad) { console.error('PERF PROBE FAILED'); process.exit(1); }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
