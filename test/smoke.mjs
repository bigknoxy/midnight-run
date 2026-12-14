#!/usr/bin/env node
/**
 * Headless smoke test: boots the game in Chrome, drives it with synthetic
 * input and asserts that it actually renders and advances. Used by CI.
 */
import { spawnSync } from 'node:child_process';

const url = process.argv[2] || 'file://' + process.cwd() + '/index.html';
const probe = `(function(){
  const out={};
  out.errors=window.__err||null;
  try{
    window.__start();
    window.__key('KeyW',true);
    for(let i=0;i<240;i++) update(1/60);
    out.state=G.state; out.dist=+G.dist.toFixed(1); out.kmh=Math.round(G.car.speed*3.6);
    out.traffic=G.traffic.length;
    const png=window.__png();
    out.canvasChars=png.length;
    // a blank canvas compresses to a tiny PNG
    out.rendered=png.length>20000;
    out.fbo=!!postEnabled;
    out.ok=(!out.errors && out.state==='play' && out.dist>20 && out.kmh>40 && out.rendered && out.fbo);
  }catch(e){ out.ok=false; out.exception=String(e&&e.message||e); }
  return out;
})()`;

const r = spawnSync(process.execPath, ['test/cdp.mjs', url, '/tmp/smoke.png', '4000', probe], {
  encoding: 'utf-8', timeout: 180000
});
const m = r.stdout && r.stdout.match(/EVAL: (.*)/);
if (!m) { console.error('SMOKE FAIL: no probe result\n' + (r.stdout||'') + (r.stderr||'')); process.exit(1); }
let res; try { res = JSON.parse(m[1]); if (typeof res === 'string') res = JSON.parse(res); } catch { console.error('SMOKE FAIL: unparsable probe output: ' + m[1]); process.exit(1); }
console.log('smoke: ' + JSON.stringify(res));
if (!res.ok) { console.error('SMOKE FAIL'); process.exit(1); }
console.log('SMOKE PASS');
