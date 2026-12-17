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
      // the animation loop is throttled in headless: draw a frame explicitly
      await p.evaluate('render(1/60)');
      const png = await p.evaluate('window.__png()');
      assert(typeof png === 'string' && png.length > 30000, 'canvas capture too small: ' + (png || '').length);
      const stats = await p.evaluate(`(function(){
        // the drawing buffer can be cleared by the compositor between frames:
        // draw again immediately before sampling
        render(1/60);
        const c=document.getElementById('gl');
        const gl2=c.getContext('webgl');
        const W=c.width,H=c.height;
        const px=new Uint8Array(4*64);
        // sample the middle of the frame: the corners are heavily vignetted
        gl2.bindFramebuffer(gl2.FRAMEBUFFER,null);
        gl2.readPixels(Math.floor(W/2)-4,Math.floor(H/2)-4,8,8,gl2.RGBA,gl2.UNSIGNED_BYTE,px);
        let lit=0,sum=0; for(let i=0;i<64;i++){const l=px[i*4]+px[i*4+1]+px[i*4+2]; sum+=l; if(l>24) lit++;}
        return {lit:lit,mean:sum/64};
      })()`);
      assert(stats.lit > 16, 'frame looks black (' + stats.lit + '/64 lit samples, mean ' + stats.mean.toFixed(1) + ')');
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
        window.__start();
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
        window.__start();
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
        window.__start();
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
    name: 'a fresh profile gets a valid random callsign that survives reload',
    async run(p) {
      const first = await p.evaluate(`(function(){
        const s=JSON.parse(localStorage.getItem('mr.save.v2')||'{}');
        return {name:SAVE.name, stored:s.name};
      })()`);
      assert(first.name && first.name.length >= 1 && first.name.length <= 12, 'fresh callsign is empty or too long: ' + JSON.stringify(first.name));
      assert(/^[A-Z0-9 _-]+$/.test(first.name), 'fresh callsign has invalid characters: ' + first.name);
      eq(first.stored, first.name, 'random callsign was not persisted on first boot');
      await p.goto(GAME, 600);
      const second = await p.evaluate('SAVE.name');
      eq(second, first.name, 'callsign changed after a reload');
    }
  },
  {
    name: 'clearing the callsign never persists an empty name',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start();
        document.getElementById('btnPause').click();
        document.querySelector('[data-act="settings"]').click();
        const nm=document.getElementById('optName');
        const original=SAVE.name;
        nm.value=''; nm.dispatchEvent(new Event('input',{bubbles:true})); nm.dispatchEvent(new Event('change',{bubbles:true}));
        const afterClear=SAVE.name;
        nm.value='new pilot!'; nm.dispatchEvent(new Event('change',{bubbles:true}));
        const cleaned=SAVE.name;
        nm.value=''; nm.dispatchEvent(new Event('blur'));
        const afterBlur=SAVE.name;
        const stored=JSON.parse(localStorage.getItem('mr.save.v2')||'{}').name;
        return {original,afterClear,cleaned,afterBlur,stored,value:nm.value};
      })()`);
      assert(r.original && /^[A-Z0-9 _-]+$/.test(r.original), 'no valid starting callsign');
      eq(r.afterClear, r.original, 'clearing the input wiped the callsign');
      eq(r.cleaned, 'NEW PILOT', 'custom callsign was not sanitised/applied');
      eq(r.afterBlur, 'NEW PILOT', 'empty blur did not restore a valid callsign');
      eq(r.stored, 'NEW PILOT', 'callsign persistence mismatch');
      eq(r.value, 'NEW PILOT', 'input still shows an empty callsign');
    }
  },
  {
    name: 'the save survives a page reload',
    async run(p) {
      await p.evaluate(`(function(){
        window.__start();
        window.__key('KeyW',true);
        for(let i=0;i<120;i++) update(1/60);
        G.traffic.length=0;
        G.traffic.push({z:G.car.z+2,lat:G.car.lat,speed:0,tint:[1,1,1],latBase:G.car.lat,passed:false,sway:0});
        update(1/60);                       // crash -> the run is recorded
        window.__key('KeyW',false);
        SAVE.name='NIGHTRUNNER';
        SAVE.totals.dist=12345;
        persist();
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
    name: 'leaderboard rows show known city and skin badges safely',
    async run(p) {
      const r = await p.evaluate(`(function(){
        LB.entries=[
          {name:'ALPHA',score:100,dist:50,city:'neo',skin:'vapor',ts:1},
          {name:'BRAVO',score:90,dist:40,city:'<img src=x>',skin:'nope',ts:2},
          {name:'CHARLIE',score:80,dist:30,ts:3}
        ];
        LB.ready=true; renderPanel('scores');
        const card=document.getElementById('panelCard');
        return {text:card.textContent,html:card.innerHTML,
                badges:[...card.querySelectorAll('.badge')].map(b=>b.textContent)};
      })()`);
      assert(/NEO-TOKYO/.test(r.text), 'city badge missing');
      assert(/VAPOR WAVE/.test(r.text), 'skin badge missing');
      assert(r.badges.length === 2, 'unknown/invalid ids should not produce badges: ' + JSON.stringify(r.badges));
      assert(!/<img/i.test(r.html), 'unsafe city value was injected as HTML');
    }
  },
  {
    name: 'leaderboard filters by city and skin and shows your rank outside the top ten',
    async run(p) {
      const r = await p.evaluate(`(function(){
        const entries=[];
        for(let i=0;i<11;i++)entries.push({name:'P'+i,score:1000-i,dist:500,city:'kowloon',skin:'noir',ts:i});
        entries.push({name:'ME',score:100,dist:50,city:'kowloon',skin:'toxic',ts:20});
        entries.push({name:'NEO1',score:900,dist:400,city:'neo',skin:'noir',ts:21});
        LB.entries=entries; LB.ready=true; SAVE.name='ME';
        document.getElementById('btnScores').click();
        const card=()=>document.getElementById('panelCard');
        const allRank=!!card().querySelector('.yourrank');
        const citySel=card().querySelector('[data-filter="city"]');
        citySel.value='kowloon'; citySel.dispatchEvent(new Event('change',{bubbles:true}));
        const kowloonRows=card().querySelectorAll('.tbl tbody tr').length;
        const kowloonRank=card().querySelector('.yourrank');
        const rankText=kowloonRank?kowloonRank.textContent:'';
        const citySel2=card().querySelector('[data-filter="city"]');
        citySel2.value='offshore'; citySel2.dispatchEvent(new Event('change',{bubbles:true}));
        const empty=card().textContent.indexOf('no entries match')>=0;
        const citySel3=card().querySelector('[data-filter="city"]');
        citySel3.value='kowloon'; citySel3.dispatchEvent(new Event('change',{bubbles:true}));
        const skinSel=card().querySelector('[data-filter="skin"]');
        skinSel.value='toxic'; skinSel.dispatchEvent(new Event('change',{bubbles:true}));
        const toxicRows=card().querySelectorAll('.tbl tbody tr').length;
        const toxicHasMe=/ME/.test(card().textContent);
        const toxicRank=!!card().querySelector('.yourrank');
        document.querySelector('[data-act="close"]').click();
        return {allRank,kowloonRows,rankText,empty,toxicRows,toxicHasMe,toxicRank};
      })()`);
      assert(r.allRank, 'your-rank row missing when ranked outside top 10');
      assert(r.kowloonRows === 10, 'expected top 10 rows for kowloon, got ' + r.kowloonRows);
      assert(/#12/.test(r.rankText) && /ME/.test(r.rankText), 'your-rank row is wrong: ' + r.rankText);
      assert(r.empty, 'empty filter state not shown');
      assert(r.toxicRows === 1 && r.toxicHasMe, 'skin filter did not isolate the matching entry');
      assert(!r.toxicRank, 'your-rank row should not duplicate a player already in the visible rows');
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
          window.__key('KeyW',true);
          for(let i=0;i<60;i++) update(1/60);
          window.__key('KeyW',false);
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
    name: 'pausing suspends the audio and resuming cannot burst the sequencer',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start();
        for(let i=0;i<60;i++) update(1/60);
        const ready=audio.ready;
        document.getElementById('btnPause').click();
        const paused=G.paused, ctxState=audio.ctx?audio.ctx.state:'none';
        // pretend we were paused for a long time
        if(audio.nextNote)audio.nextNote-=120;
        const stale=audio.nextNote;
        document.querySelector('[data-act="resume"]').click();
        let rebased=0, drift=999;
        if(audio.ready&&audio.nextNote){
          musicTick();
          // the sequencer must be re-based onto the clock, not replay the backlog
          drift=Math.abs(audio.nextNote-audio.ctx.currentTime);
          rebased=drift<1.0?1:0;
        }
        return {ready:ready,paused:paused,ctxState:ctxState,rebased:rebased,drift:drift,resumed:!G.paused,stale:stale};
      })()`);
      assert(r.ready, 'audio was not initialised');
      assert(r.paused, 'the game did not pause');
      assert(r.resumed, 'the game did not resume');
      assert(r.rebased === 1, 'the sequencer did not re-base after a long pause (drift ' + r.drift + 's)');
    }
  },
  {
    name: 'resetting the save clears everything, including the menu readout',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start(); window.__key('KeyW',true);
        for(let i=0;i<240;i++) update(1/60);
        G.traffic.length=0;
        G.traffic.push({z:G.car.z+2,lat:G.car.lat,speed:0,tint:[1,1,1],latBase:G.car.lat,passed:false,sway:0});
        update(1/60);
        const before={scores:SAVE.scores.length,best:SAVE.best.dist,tag:document.getElementById('best').textContent};
        // the crash screen cannot be paused: start a fresh run first
        window.__start();
        const pauseBtn=document.getElementById('btnPause');
        pauseBtn.click();
        document.querySelector('[data-act="settings"]').click();
        document.querySelector('[data-act="reset"]').click();   // first click arms it
        const armed=document.getElementById('panelCard').textContent.indexOf('CONFIRM RESET')>=0;
        const midScores=SAVE.scores.length;
        document.querySelector('[data-act="reset"]').click();   // second click wipes
        const after={scores:SAVE.scores.length,best:SAVE.best.dist,tag:document.getElementById('best').textContent,
                     totals:SAVE.totals.dist, stored:JSON.parse(localStorage.getItem('mr.save.v2')||'{}'), name:SAVE.name};
        return {before:before,after:after,armed:armed,midScores:midScores};
      })()`);
      assert(r.before.scores > 0, 'no run was recorded to begin with');
      assert(r.armed, 'the first reset click did not ask for confirmation');
      assert(r.midScores === r.before.scores, 'the first reset click already wiped the save');
      assert(r.after.scores === 0, 'scores survived the reset');
      assert(r.after.best === 0, 'the best distance survived the reset');
      assert(r.after.totals === 0, 'the totals survived the reset');
      assert(r.after.name && /^[A-Z0-9 _-]{1,12}$/.test(r.after.name), 'reset did not leave a valid random callsign: ' + r.after.name);
      assert(r.after.tag.indexOf('0 M') >= 0, 'the menu readout still shows the old best: ' + r.after.tag);
    }
  },
  {
    name: 'changing the city rebuilds the visible world',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start();
        SAVE.totals.dist=40000; persist();
        document.getElementById('btnPause').click();
        document.querySelector('[data-act="settings"]').click();
        const beforeSigns=world.signs.length;
        const beforeCity=SAVE.city;
        const beforeFog=FOG_COL.slice();
        const target=(beforeCity+1)%CITIES.length;
        document.querySelectorAll('[data-act="city"]')[target].click();
        return {beforeCity:beforeCity, city:SAVE.city, target:target,
                signs:world.signs.length, fog:FOG_COL.slice(), beforeFog:beforeFog,
                chunk:builtChunk, chunkZ:Math.floor(G.car.z/CHUNK)};
      })()`);
      assert(r.city === r.target, 'the city was not applied');
      assert(r.chunk === r.chunkZ, 'the visible chunks were not rebuilt');
      assert(String(r.fog) !== String(r.beforeFog), 'the city palette did not change');
      assert(r.signs > 0, 'the city rebuild left no neon signs');
    }
  },
  {
    name: 'the HUD buttons never overlap the score readout',
    async run(p) {
      const r = await p.evaluate(`(function(){
        function box(id){const e=document.getElementById(id);const b=e.getBoundingClientRect();
          return {l:b.left,t:b.top,r:b.right,b:b.bottom};}
        function overlap(a,b){return !(a.r<=b.l||b.r<=a.l||a.b<=b.t||b.b<=a.t);}
        const pause=box('btnPause'), scores=box('btnScores'), topR=box('topR');
        return {overlapPause:overlap(pause,topR),overlapScores:overlap(scores,topR),
                pause:pause,topR:topR};
      })()`);
      assert(!r.overlapPause, 'the pause button overlaps the score readout');
      assert(!r.overlapScores, 'the scores button overlaps the score readout');
    }
  },
  {
    name: 'hotkeys do not fire while a panel is open',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start(); window.__key('KeyW',true);
        for(let i=0;i<60;i++) update(1/60);
        window.__key('KeyW',false);
        document.getElementById('btnPause').click();
        const cam0=G.camMode, muted0=SAVE.muted, dist0=G.dist;
        const ev=(code)=>window.dispatchEvent(new KeyboardEvent('keydown',{code:code,bubbles:true}));
        ev('KeyC'); ev('KeyM'); ev('KeyR'); ev('Enter');
        for(let i=0;i<20;i++) frame(1/60);
        return {cam:G.camMode,cam0:cam0,muted:SAVE.muted,muted0:muted0,dist:G.dist,dist0:dist0,
                panel:document.getElementById('panel').classList.contains('on'),state:G.state};
      })()`);
      assert(r.cam === r.cam0, 'the camera cycled while a panel was open');
      assert(r.muted === r.muted0, 'the audio toggled while a panel was open');
      assert(r.dist === r.dist0, 'a hotkey reset the run while paused');
      assert(r.panel, 'the panel closed on a hotkey');
    }
  },
  {
    name: 'persist reports success and failure honestly',
    async run(p) {
      const r = await p.evaluate(`(function(){
        const okSave=persist();
        let threw=null, blocked=false;
        try{
          const real=window.localStorage;
          Object.defineProperty(window,'localStorage',{configurable:true,get(){throw new Error('denied');}});
          blocked = (persist()===false);
          Object.defineProperty(window,'localStorage',{configurable:true,value:real});
        }catch(e){threw=String(e&&e.message||e);}
        return {okSave:okSave,blocked:blocked,threw:threw};
      })()`);
      assert(!r.threw, 'persist threw: ' + r.threw);
      assert(r.okSave === true, 'persist did not report success');
      assert(r.blocked === true, 'persist did not report failure when storage is blocked');
    }
  },
  {
    name: 'save export and import round-trip and reject invalid data',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start();
        SAVE.totals.dist=20000; SAVE.skin=2; SAVE.city=1; SAVE.units='mph'; SAVE.name='EXPORTER';
        persist();
        const json=window.__exportSave();
        const parsed=JSON.parse(json);
        SAVE=freshSave(); persist(); applyCity(); rebuildCarMesh();
        const ok=window.__importSave(json);
        const after={name:SAVE.name,dist:SAVE.totals.dist,skin:SAVE.skin,city:SAVE.city,units:SAVE.units,
                     fog:FOG_COL.slice(),stored:JSON.parse(localStorage.getItem('mr.save.v2')||'{}')};
        const beforeName=SAVE.name;
        const bad=[window.__importSave('not json'),window.__importSave('{"evil":1}'),
                   window.__importSave('[]'),window.__importSave(JSON.stringify({totals:{dist:1},x:'a'.repeat(20001)}))];
        const afterBad={name:SAVE.name,dist:SAVE.totals.dist};
        // the Settings UI exposes export/import and the import box
        document.getElementById('btnPause').click();
        document.querySelector('[data-act="settings"]').click();
        const hasExport=!!document.querySelector('[data-act="export"]');
        const hasImport=!!document.querySelector('[data-act="import"]');
        document.querySelector('[data-act="import"]').click();
        const boxOpen=document.getElementById('importBox').classList.contains('on');
        return {ok,parsed:{name:parsed.name,dist:parsed.totals.dist},after,okBad:bad,afterBad,beforeName,
                hasExport,hasImport,boxOpen};
      })()`);
      assert(r.ok, 'valid save export did not import');
      eq(r.parsed.name, 'EXPORTER', 'exported name');
      eq(r.parsed.dist, 20000, 'exported distance');
      eq(r.after.name, 'EXPORTER', 'imported name');
      eq(r.after.dist, 20000, 'imported distance');
      eq(r.after.skin, 2, 'imported skin');
      eq(r.after.city, 1, 'imported city');
      eq(r.after.units, 'mph', 'imported units');
      assert(String(r.after.fog) !== String([0.040,0.052,0.105]), 'imported city palette was not applied');
      eq(r.after.stored.name, 'EXPORTER', 'imported save was not persisted');
      for (const b of r.okBad) assert(b === false, 'invalid import was accepted');
      eq(r.afterBad.name, r.beforeName, 'invalid import changed the live save');
      eq(r.afterBad.dist, 20000, 'invalid import corrupted the live totals');
      assert(r.hasExport && r.hasImport, 'Settings is missing export/import buttons');
      assert(r.boxOpen, 'the import box did not open');
    }
  },
  {
    name: 'a corrupt save file is recovered instead of bricking the game',
    async run(p) {
      const r = await p.evaluate(`(function(){
        const cases=[{},{totals:{}},{scores:{}},{skin:'x'},{city:99},{units:'furlongs'},{best:'nope'},
                     {scores:[null,{name:'ok',score:'x'},{name:'ok2',score:5}]}];
        const out=[];
        for(const c of cases){
          localStorage.setItem('mr.save.v2',JSON.stringify(c));
          let threw=null,ok=false;
          try{ const s=loadSave(); ok=(s&&typeof s==='object'&&Number.isFinite(s.totals.dist)); }
          catch(e){threw=String(e&&e.message||e);}
          out.push({threw:threw,ok:ok});
        }
        localStorage.removeItem('mr.save.v2');
        return JSON.stringify(out);
      })()`);
      const res = JSON.parse(r);
      for (const c of res) {
        assert(!c.threw, 'a corrupt save threw: ' + c.threw);
        assert(c.ok, 'a corrupt save was not recovered');
      }
    }
  },
  {
    name: 'gamepad input drives, steers, boosts and toggles pause',
    async run(p) {
      const r = await p.evaluate(`(function(){
        const orig=navigator.getGamepads;
        const pad={connected:true,axes:[0,0,0,0],buttons:[]};
        for(let i=0;i<17;i++)pad.buttons[i]={pressed:false,value:0};
        Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[pad]});
        try{
          window.__start(); window.__key('KeyW',false);
          const b=(i,v)=>{pad.buttons[i]={pressed:v>0.5,value:v};};
          b(7,1);
          for(let i=0;i<120;i++)update(1/60);
          const speed=G.car.speed;
          b(7,0);
          pad.axes[0]=1;
          for(let i=0;i<30;i++)update(1/60);
          const steer=G.car.steer, latVel=G.car.latVel;
          pad.axes[0]=0;
          const boost0=G.car.boost; b(0,1);
          for(let i=0;i<30;i++)update(1/60);
          const boost1=G.car.boost; b(0,0);
          b(9,1); frame(1/60);
          const paused=G.paused, panelOpen=PANEL==='pause';
          b(9,0); frame(1/60);
          b(9,1); frame(1/60);
          const resumed=!G.paused && !PANEL;
          b(9,0);
          return {speed,steer,latVel,boost0,boost1,paused,panelOpen,resumed};
        }finally{Object.defineProperty(navigator,'getGamepads',{configurable:true,value:orig});}
      })()`);
      assert(r.speed > 10, 'gamepad throttle did not move the car: ' + r.speed);
      assert(r.steer > 0.2 && r.latVel > 0, 'gamepad stick did not steer: ' + JSON.stringify(r));
      assert(r.boost1 < r.boost0 - 2, 'gamepad nitrous did not drain boost');
      assert(r.paused && r.panelOpen, 'gamepad Start did not pause and open the pause panel');
      assert(r.resumed, 'gamepad Start did not resume/close the panel');
    }
  },
  {
    name: 'hiding the tab pauses the run and unload is guarded only while driving',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start(); window.__key('KeyW',true);
        for(let i=0;i<60;i++)update(1/60);
        window.__key('KeyW',false);
        const evUnload=(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;})();
        const old=Object.getOwnPropertyDescriptor(document,'hidden');
        Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
        document.dispatchEvent(new Event('visibilitychange'));
        const paused=G.paused, panelOpen=PANEL==='pause'&&document.getElementById('panel').classList.contains('on');
        const d0=G.dist; for(let i=0;i<20;i++)frame(1/60); const d1=G.dist;
        const evPaused=(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;})();
        Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});
        document.dispatchEvent(new Event('visibilitychange'));
        const stillPaused=G.paused;
        if(old)Object.defineProperty(document,'hidden',old); else delete document.hidden;
        document.querySelector('[data-act="resume"]').click();
        toMenu();
        const evMenu=(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;})();
        return {evUnload,paused,panelOpen,advanced:d1-d0,evPaused,stillPaused,evMenu};
      })()`);
      assert(r.evUnload, 'beforeunload was not guarded while actively driving');
      assert(r.paused && r.panelOpen, 'hiding the tab did not pause and show the pause panel');
      assert(r.advanced === 0, 'the run advanced while hidden');
      assert(!r.evPaused, 'beforeunload remained guarded while paused');
      assert(r.stillPaused, 'returning to the tab auto-resumed the game');
      assert(!r.evMenu, 'beforeunload was guarded on the menu');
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
  },
  {
    name: 'pausing or crashing clears held touch inputs',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start();
        const gas=document.getElementById('tGas');
        gas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:7}));
        const held=keys.KeyW===true;
        document.getElementById('btnPause').click();       // pause must release held pads
        const pausedClear=(keys.KeyW===false)&&!gas.classList.contains('act');
        document.querySelector('[data-act="resume"]').click();
        window.__start();
        gas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:8}));
        G.traffic.length=0;
        G.traffic.push({z:G.car.z+2,lat:G.car.lat,speed:0,tint:[1,1,1],latBase:G.car.lat,passed:false,sway:0});
        update(1/60);                                        // crash must release too
        return {held:held,pausedClear:pausedClear,state:G.state,crashClear:keys.KeyW===false,act:gas.classList.contains('act')};
      })()`);
      assert(r.held, 'touch throttle did not register');
      assert(r.pausedClear, 'pausing left the touch throttle held');
      assert(r.state === 'crash', 'the collision did not happen');
      assert(r.crashClear && !r.act, 'crashing left the touch throttle held');
    }
  }
];

/* Tests that only make sense in a phone-sized viewport. */
export const mobileSuite = [
  {
    name: 'the phone HUD never overlaps the score readout',
    async run(p) {
      const r = await p.evaluate(`(function(){
        function box(id){const e=document.getElementById(id);const b=e.getBoundingClientRect();
          return {l:b.left,t:b.top,r:b.right,b:b.bottom};}
        function overlap(a,b){return !(a.r<=b.l||b.r<=a.l||a.b<=b.t||b.b<=a.t);}
        window.__start();
        const dial=box('dial'), topR=box('topR'), meters=box('meters'), topL=box('topL');
        const nitro=box('tNitro'), gas=box('tGas'), left=box('tLeft');
        return {dialTop:topR, overlapDial:overlap(dial,topR), overlapMeters:overlap(meters,topL),
                overlapDialTopL:overlap(dial,topL), overlapTopRNitro:overlap(topR,nitro),
                overlapTopRGas:overlap(topR,gas), overlapDialNitro:overlap(dial,nitro),
                overlapLeftMeters:overlap(left,meters),
                vw:innerWidth, vh:innerHeight};
      })()`);
      assert(!r.overlapDial, 'the speedometer overlaps the score readout on a phone');
      assert(!r.overlapMeters, 'the nitrous meter overlaps the distance readout on a phone');
      assert(!r.overlapDialTopL, 'the speedometer overlaps the distance readout on a phone');
      assert(!r.overlapTopRNitro, 'the nitro pad overlaps the score readout on a phone');
      assert(!r.overlapTopRGas, 'the throttle pad overlaps the score readout on a phone');
      assert(!r.overlapDialNitro, 'the speedometer overlaps the nitro pad on a phone');
      assert(!r.overlapLeftMeters, 'the steer pad overlaps the nitrous meter on a phone');
    }
  },
  {
    name: 'the touch pads appear only while driving',
    async run(p) {
      const r = await p.evaluate(`(function(){
        const pad=document.getElementById('touch');
        const menuVisible=getComputedStyle(pad).display;
        window.__start();
        const playing=getComputedStyle(pad).display;
        document.getElementById('btnPause').click();
        const paused=getComputedStyle(pad).display;
        document.querySelector('[data-act="menu"]').click();
        const menu=getComputedStyle(pad).display;
        return {menuVisible:menuVisible,playing:playing,paused:paused,menu:menu};
      })()`);
      assert(r.menuVisible === 'none', 'the touch pads are visible on the menu');
      assert(r.playing === 'block', 'the touch pads are hidden while driving');
      assert(r.paused === 'none', 'the touch pads are visible while paused');
      assert(r.menu === 'none', 'the touch pads are visible back on the menu');
    }
  }
];

/* Landscape phone viewport. */
export const landscapeSuite = [
  {
    name: 'landscape phone layout keeps the dial and touch pads apart',
    async run(p) {
      const r = await p.evaluate(`(function(){
        function box(id){const e=document.getElementById(id);const b=e.getBoundingClientRect();
          return {l:b.left,t:b.top,r:b.right,b:b.bottom};}
        function overlap(a,b){return !(a.r<=b.l||b.r<=a.l||a.b<=b.t||b.b<=a.t);}
        window.__start();
        const dial=box('dial'), gas=box('tGas'), nitro=box('tNitro'), topR=box('topR'), brake=box('tBrake');
        const topL=box('topL'), left=box('tLeft'), meters=box('meters');
        const menu=document.getElementById('menu');
        const menuOverflow=getComputedStyle(menu).overflowY;
        return {overlapGas:overlap(dial,gas),overlapNitro:overlap(dial,nitro),
                overlapTopR:overlap(dial,topR),overlapBrake:overlap(dial,brake),
                overlapDialTopL:overlap(dial,topL),overlapDialLeft:overlap(dial,left),
                overlapLeftMeters:overlap(left,meters),overlapTopRNitro:overlap(topR,nitro),
                overlapTopRGas:overlap(topR,gas),
                menuOverflow:menuOverflow,vw:innerWidth,vh:innerHeight};
      })()`);
      assert(!r.overlapGas, 'the dial overlaps the throttle pad in landscape');
      assert(!r.overlapNitro, 'the dial overlaps the nitro pad in landscape');
      assert(!r.overlapTopR, 'the dial overlaps the score readout in landscape');
      assert(!r.overlapBrake, 'the dial overlaps the brake pad in landscape');
      assert(!r.overlapDialTopL, 'the dial overlaps the distance readout in landscape');
      assert(!r.overlapDialLeft, 'the dial overlaps the steer pad in landscape');
      assert(!r.overlapLeftMeters, 'the steer pad overlaps the nitrous meter in landscape');
      assert(!r.overlapTopRNitro, 'the nitro pad overlaps the score readout in landscape');
      assert(!r.overlapTopRGas, 'the throttle pad overlaps the score readout in landscape');
      assert(r.menuOverflow === 'auto' || r.menuOverflow === 'scroll', 'the menu cannot scroll on a short screen');
    }
  }
];

/* Short portrait viewport (phone with the browser address bar visible). */
export const shortSuite = [
  {
    name: 'short portrait phone layout keeps the meters clear of the distance readout',
    async run(p) {
      const r = await p.evaluate(`(function(){
        function box(id){const e=document.getElementById(id);const b=e.getBoundingClientRect();
          return {l:b.left,t:b.top,r:b.right,b:b.bottom};}
        function overlap(a,b){return !(a.r<=b.l||b.r<=a.l||a.b<=b.t||b.b<=a.t);}
        window.__start();
        const meters=box('meters'), topL=box('topL'), dial=box('dial'), nitro=box('tNitro');
        const left=box('tLeft'), topR=box('topR'), gas=box('tGas');
        return {overlapTopL:overlap(meters,topL),overlapNitro:overlap(dial,nitro),
                overlapTopRNitro:overlap(topR,nitro),overlapLeftMeters:overlap(left,meters),
                overlapTopRGas:overlap(topR,gas),
                vw:innerWidth,vh:innerHeight};
      })()`);
      assert(!r.overlapTopL, 'the nitrous meter overlaps the distance readout on a short phone');
      assert(!r.overlapNitro, 'the dial overlaps the nitro pad on a short phone');
      assert(!r.overlapTopRNitro, 'the nitro pad overlaps the score readout on a short phone');
      assert(!r.overlapTopRGas, 'the throttle pad overlaps the score readout on a short phone');
      assert(!r.overlapLeftMeters, 'the steer pad overlaps the nitrous meter on a short phone');
    }
  }
];
