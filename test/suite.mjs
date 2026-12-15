/**
 * Behavioural test suite for MIDNIGHT RUN.
 *
 * Every case drives the real game in a real browser and asserts on what
 * actually happened - no mocks, no stubs.
 */

export function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'assertion failed');
}
export function eq(a, b, msg) {
  if (a !== b) throw new Error(`${msg || 'not equal'}: got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`);
}

const GAME = 'file://' + (process.cwd().endsWith('/test') ? process.cwd().replace(/\/test$/, '') : process.cwd()) + '/index.html';

export const suite = [
  {
    name: 'boots with a live WebGL context and no console errors',
    async run(p) {
      await p.goto(GAME, 3500);
      const r = await p.evaluate(`(function(){
        return {gl: typeof gl!=='undefined' && !!gl, lost: gl.isContextLost(),
                boot: document.getElementById('boot').classList.contains('hidden'),
                state: G.state, frame: window.__frames};
      })()`);
      assert(r.gl, 'no WebGL context');
      assert(!r.lost, 'context lost');
      assert(r.boot, 'boot overlay still visible');
      eq(r.state, 'menu', 'initial state');
      const errs = p.errors().filter(e => !/favicon|ERR_/.test(e.text));
      assert(errs.length === 0, 'console errors: ' + JSON.stringify(errs).slice(0, 400));
    }
  },
  {
    name: 'renders a non-blank, lit frame',
    async run(p) {
      const png = await p.evaluate('window.__png()');
      assert(typeof png === 'string' && png.length > 30000, 'canvas capture too small: ' + (png || '').length);
      const stats = await p.evaluate(`(function(){
        const c=document.getElementById('gl');
        const gl2=c.getContext('webgl');
        const px=new Uint8Array(4*64);
        gl2.bindFramebuffer(gl2.FRAMEBUFFER,null);
        gl2.readPixels(20,20,8,8,gl2.RGBA,gl2.UNSIGNED_BYTE,px);
        let lit=0; for(let i=0;i<64;i++) if(px[i*4]+px[i*4+1]+px[i*4+2]>18) lit++;
        return {lit:lit};
      })()`);
      assert(stats.lit > 4, 'frame looks black (' + stats.lit + '/64 lit samples)');
    }
  },
  {
    name: 'accelerates, scores and records distance',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start(); window.__key('KeyW',true);
        for(let i=0;i<240;i++) update(1/60);
        return {kmh:G.car.speed*3.6, dist:G.dist, score:G.score, state:G.state};
      })()`);
      assert(r.state === 'play', 'not playing');
      assert(r.kmh > 60, 'did not accelerate: ' + r.kmh.toFixed(1));
      assert(r.dist > 50, 'no distance: ' + r.dist);
      assert(r.score > 50, 'no score: ' + r.score);
    }
  },
  {
    name: 'steers, drifts and respects the barriers',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__key('KeyD',true);
        for(let i=0;i<120;i++) update(1/60);
        const right=G.car.lat;
        window.__key('KeyD',false); window.__key('KeyA',true);
        for(let i=0;i<120;i++) update(1/60);
        const left=G.car.lat;
        window.__key('KeyA',false);
        return {right:right, left:left, limit:6.08};
      })()`);
      assert(r.right > 0.5, 'steering right did nothing: ' + r.right);
      assert(r.left < r.right - 1, 'steering left did nothing');
      assert(r.right <= r.limit + 0.01, 'car left the road: ' + r.right);
    }
  },
  {
    name: 'nitrous consumes the meter and adds speed',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__key('KeyW',true); for(let i=0;i<120;i++) update(1/60);
        const before={b:G.car.boost,s:G.car.speed};
        window.__key('Space',true);
        for(let i=0;i<90;i++) update(1/60);
        const after={b:G.car.boost,s:G.car.speed,boosting:G.car.boosting};
        window.__key('Space',false); window.__key('KeyW',false);
        return {before:before, after:after, boosting:after.boosting};
      })()`);
      assert(r.boosting, 'boost not engaged');
      assert(r.after.b < r.before.b - 5, 'boost meter did not drain');
      assert(r.after.s > r.before.s, 'boost did not add speed');
    }
  },
  {
    name: 'collides with traffic and shows the crash screen',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__key('KeyW',false);
        for(let i=0;i<60;i++) update(1/60);
        G.traffic.length=0;
        G.traffic.push({z:G.car.z+2,lat:G.car.lat,speed:0,tint:[1,1,1],latBase:G.car.lat,passed:false,sway:0});
        update(1/60);
        return {state:G.state, ui:document.getElementById('crash').classList.contains('on'),
                scores:(JSON.parse(localStorage.getItem('mr.save.v2')||'{}').scores||[]).length};
      })()`);
      eq(r.state, 'crash', 'collision not detected');
      assert(r.ui, 'crash screen not shown');
      assert(r.scores >= 1, 'run was not recorded');
    }
  },
  {
    name: 'pause panel opens, shows the run and closes again',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start();
        document.getElementById('btnPause').click();
        const open=document.getElementById('panel').classList.contains('on');
        const txt=document.getElementById('panelCard').textContent;
        document.querySelector('[data-act="resume"]').click();
        return {open:open, hasResume:/RESUME/i.test(txt), hasSettings:/SETTINGS/i.test(txt),
                closed:!document.getElementById('panel').classList.contains('on'), paused:G.paused};
      })()`);
      assert(r.open, 'pause panel did not open');
      assert(r.hasResume, 'pause panel missing the resume action');
      assert(r.hasSettings, 'pause panel missing settings');
      assert(r.closed, 'pause panel did not close');
      assert(!r.paused, 'game still paused after resuming');
    }
  },
  {
    name: 'settings switches the speedometer between km/h and mph',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start();
        window.__key('KeyW',true); for(let i=0;i<180;i++) update(1/60);
        const kmhLabel=document.getElementById('spdUnit').textContent;
        const kmhOf50=fmtSpeed(50);
        document.getElementById('btnPause').click();
        document.querySelector('[data-act="settings"]').click();
        document.querySelector('[data-act="units"]').click();
        updateHUD(0);
        const mphLabel=document.getElementById('spdUnit').textContent;
        const mphOf50=fmtSpeed(50);
        document.querySelector('[data-act="close"]').click();
        return {kmhLabel:kmhLabel,kmhOf50:kmhOf50,mphLabel:mphLabel,mphOf50:mphOf50,
                saved:JSON.parse(localStorage.getItem('mr.save.v2')||'{}').units};
      })()`);
      eq(r.kmhLabel, 'KM/H', 'default unit label');
      eq(r.mphLabel, 'MPH', 'unit label after switching');
      eq(r.kmhOf50, 180, 'km/h conversion of 50 m/s');
      eq(r.mphOf50, 112, 'mph conversion of 50 m/s');
      eq(r.saved, 'mph', 'unit preference not persisted');
    }
  },
  {
    name: 'locked skins and cities refuse to be selected, unlocked ones apply',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start();
        document.getElementById('btnPause').click();
        document.querySelector('[data-act="settings"]').click();
        const skins=[...document.querySelectorAll('[data-act="skin"]')];
        const cities=[...document.querySelectorAll('[data-act="city"]')];
        const before={skin:SAVE.skin,city:SAVE.city,fog:FOG_COL.slice()};
        skins[2].click();                       // locked at 0 m travelled
        const afterLock={skin:SAVE.skin};
        SAVE.totals.dist=40000; persist();       // unlock everything
        renderPanel('settings');
        document.querySelectorAll('[data-act="skin"]')[3].click();
        const afterSkin={skin:SAVE.skin,body:CAR_BLACK.slice()};
        renderPanel('settings');
        document.querySelectorAll('[data-act="city"]')[2].click();
        const afterCity={city:SAVE.city,fog:FOG_COL.slice()};
        document.querySelector('[data-act="close"]').click();
        return {before:before,afterLock:afterLock,afterSkin:afterSkin,afterCity:afterCity,
                skins:skins.length,cities:cities.length};
      })()`);
      assert(r.skins >= 5, 'expected 5 skins, saw ' + r.skins);
      assert(r.cities >= 4, 'expected 4 cities, saw ' + r.cities);
      eq(r.afterLock.skin, r.before.skin, 'locked skin was applied');
      assert(r.afterSkin.skin !== r.before.skin, 'unlocked skin was not applied');
      assert(r.afterCity.city !== r.before.city, 'city was not applied');
      assert(String(r.afterCity.fog) !== String(r.before.fog), 'city did not change the palette');
    }
  },
  {
    name: 'the save survives a page reload',
    async run(p) {
      await p.evaluate(`(function(){
        window.__start();
        document.getElementById('btnPause').click();
        document.querySelector('[data-act="settings"]').click();
        const nm=document.getElementById('optName');
        nm.value='NIGHTRUNNER';
        nm.dispatchEvent(new Event('change'));
        SAVE.totals.dist=12345; persist();
      })()`);
      await p.goto(GAME, 2500);
      const r = await p.evaluate(`(function(){
        const s=JSON.parse(localStorage.getItem('mr.save.v2')||'{}');
        return {name:s.name, dist:(s.totals||{}).dist, scores:(s.scores||[]).length};
      })()`);
      eq(r.name, 'NIGHTRUNNER', 'callsign not persisted');
      eq(r.dist, 12345, 'totals not persisted');
      assert(r.scores >= 1, 'scores not persisted');
    }
  },
  {
    name: 'the leaderboard panel switches between the global and local boards',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start();
        SAVE.scores=[{name:'LOCALRUN',score:1234,dist:900,city:'neo',skin:'noir',ts:1}];
        LB.entries=[{name:'GLOBALONE',score:9999,dist:5000,city:'neo',skin:'noir',ts:2}];
        LB.ready=true;
        document.getElementById('btnScores').click();
        const card=document.getElementById('panelCard');
        const globalTxt=card.textContent;
        document.querySelector('[data-act="tab-local"]').click();
        const localTxt=document.getElementById('panelCard').textContent;
        document.querySelector('[data-act="tab-global"]').click();
        const backTxt=document.getElementById('panelCard').textContent;
        document.querySelector('[data-act="close"]').click();
        return {globalTxt:globalTxt,localTxt:localTxt,backTxt:backTxt};
      })()`);
      assert(/GLOBALONE/.test(r.globalTxt), 'the global board is not shown');
      assert(/LOCALRUN/.test(r.localTxt), 'the local board is not shown');
      assert(/GLOBALONE/.test(r.backTxt), 'switching back to the global board failed');
    }
  },
  {
    name: 'the panels are reachable and clickable with a real pointer',
    async run(p) {
      await p.goto(GAME, 2500);
      // a real click on the menu's Settings button (not a synthetic .click())
      await p.clickEl('#menuSettings');
      const open = await p.evaluate(`document.getElementById('panel').classList.contains('on')`);
      assert(open, 'Settings did not open from a real click');
      // the panel must actually receive pointer events
      const hit = await p.evaluate(`(function(){
        const btn=document.querySelector('[data-act="units"]');
        if(!btn)return 'no button';
        const r=btn.getBoundingClientRect();
        const el=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
        return el?(btn.contains(el)||el===btn?'ok':'blocked:'+el.tagName+'.'+el.className):'none';
      })()`);
      assert(hit === 'ok', 'panel content is not hit-testable: ' + hit);
      // and the button must actually respond to a real click
      const before = await p.evaluate('JSON.parse(localStorage.getItem("mr.save.v2")||"{}").units||"kmh"');
      await p.clickEl('[data-act="units"]');
      const after = await p.evaluate('JSON.parse(localStorage.getItem("mr.save.v2")||"{}").units||"kmh"');
      assert(before !== after, 'a real click on the units button did nothing');
      await p.clickEl('[data-act="close"]');
    }
  },
  {
    name: 'typing a callsign never triggers game hotkeys',
    async run(p) {
      await p.goto(GAME, 2500);
      await p.evaluate(`(function(){window.__start();
        document.getElementById('btnPause').click();
        document.querySelector('[data-act="settings"]').click();
        const nm=document.getElementById('optName'); nm.focus(); nm.value='';
      })()`);
      await p.key('KeyP', true); await p.key('KeyP', false);
      const r = await p.evaluate(`(function(){
        const nm=document.getElementById('optName');
        return {panelOpen:document.getElementById('panel').classList.contains('on'),
                paused:G.paused, focused:document.activeElement===nm};
      })()`);
      assert(r.focused, 'the callsign field lost focus');
      assert(r.panelOpen, 'typing P closed the settings panel');
      assert(r.paused, 'typing P resumed the game');
    }
  },
  {
    name: 'malformed leaderboard data cannot break the panel',
    async run(p) {
      const r = await p.evaluate(`(function(){
        const bad=[{entries:'nope'},{entries:[null]},{entries:[{name:'<img src=x onerror=alert(1)>',score:'x'}]},
                    {entries:[{name:'<b>hi</b>',score:10}]}];
        let threw=null, injected=0;
        for(const b of bad){
          try{
            LB.endpoint=''; LB.entries=sanitiseEntries(b.entries);
            LB.ready=true;
            renderPanel('scores');
            const html=document.getElementById('panelCard').innerHTML;
            if(/<img|<b>hi/.test(html))injected++;
          }catch(e){threw=String(e&&e.message||e);}
        }
        return {threw:threw,injected:injected,entries:LB.entries.length};
      })()`);
      assert(!r.threw, 'malformed leaderboard data threw: ' + r.threw);
      assert(r.injected === 0, 'leaderboard content was injected as HTML');
      assert(r.entries === 1, 'expected exactly one valid entry, got ' + r.entries);
    }
  },
  {
    name: 'a paused game does not advance and the leaderboard pauses the run',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start(); window.__key('KeyW',true);
        for(let i=0;i<120;i++) update(1/60);
        const d0=G.dist;
        document.getElementById('btnScores').click();
        const paused=G.paused;
        // drive the real frame loop: it must not advance the world while paused
        for(let i=0;i<20;i++) frame(1/60);
        const d1=G.dist;
        document.querySelector('[data-act="close"]').click();
        const resumed=!G.paused;
        for(let i=0;i<20;i++) frame(1/60);
        const d2=G.dist;
        return {d0:d0,d1:d1,d2:d2,paused:paused,resumed:resumed};
      })()`);
      assert(r.paused, 'opening the leaderboard did not pause the run');
      assert(Math.abs(r.d1 - r.d0) < 0.001, 'the car kept moving while paused: ' + r.d0 + ' -> ' + r.d1);
      assert(r.resumed, 'closing the panel did not resume the run');
      assert(r.d2 > r.d1 + 0.05, 'the game did not resume moving');
    }
  },
  {
    name: 'the game still boots when localStorage is unavailable',
    async run(p) {
      const r = await p.evaluate(`(function(){
        const real=window.localStorage;
        let threw=null;
        try{
          Object.defineProperty(window,'localStorage',{configurable:true,get(){throw new Error('denied');}});
          SAVE=freshSave();
          const okPersist=persist();
          const okLoad=!!loadSave();
          window.__start();
          for(let i=0;i<60;i++) update(1/60);
          return {threw:threw,okPersist:okPersist,okLoad:okLoad,state:G.state,dist:G.dist};
        }catch(e){threw=String(e&&e.message||e);}
        finally{ try{Object.defineProperty(window,'localStorage',{configurable:true,value:real});}catch(e){} }
        return {threw:threw};
      })()`);
      assert(!r.threw, 'the game crashed without localStorage: ' + r.threw);
      assert(r.state === 'play', 'the game did not start without localStorage');
      assert(r.dist > 0, 'the game did not run without localStorage');
    }
  },
  {
    name: 'the touch pads drive the car',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start();
        const gas=document.getElementById('tGas');
        gas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:1}));
        const down=keys.KeyW===true;
        for(let i=0;i<120;i++) update(1/60);
        const speed=G.car.speed*3.6;
        gas.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:1}));
        return {down:down, speed:speed, up:keys.KeyW===false};
      })()`);
      assert(r.down, 'throttle pad did not register');
      assert(r.speed > 20, 'throttle pad did not move the car');
      assert(r.up, 'throttle pad did not release');
    }
  }
];
