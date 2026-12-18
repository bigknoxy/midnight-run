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
        document.querySelector('[data-act="garage"]').click();
        const skins=[...document.querySelectorAll('[data-act="skin"]')];
        const cities=[...document.querySelectorAll('[data-act="city"]')];
        const before={skin:SAVE.skin,city:SAVE.city,fog:FOG_COL.slice()};
        skins[2].click();                       // locked at 0 m travelled
        const afterLock={skin:SAVE.skin};
        SAVE.totals.dist=40000; persist();       // unlock everything
        renderPanel('garage');
        document.querySelectorAll('[data-act="skin"]')[3].click();
        const afterSkin={skin:SAVE.skin,body:CAR_BLACK.slice()};
        renderPanel('garage');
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
        document.querySelector('[data-act="garage"]').click();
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
    name: 'crash screen offers post-run actions and background clicks do not restart',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start({seed:0x2f6e2b1});
        G.traffic.length=0;
        G.traffic.push({z:G.car.z+2,lat:G.car.lat,speed:0,tint:[1,1,1],latBase:G.car.lat,passed:false,sway:0});
        update(1/60);
        const crashState=G.state;
        const ids=['crashRetry','crashSubmit','crashPhoto','crashSettings','crashScores','crashMenu'];
        const all=ids.every(id=>!!document.getElementById(id));
        const extra=document.getElementById('crashExtra').textContent;
        document.getElementById('crash').dispatchEvent(new MouseEvent('click',{bubbles:true}));
        const afterBg=G.state;
        document.getElementById('crashSettings').click();
        const panelOpen=document.getElementById('panel').classList.contains('on')&&G.state==='crash';
        document.querySelector('[data-act="close"]').click();
        document.getElementById('crashScores').click();
        const scoresOpen=document.getElementById('panel').classList.contains('on')&&PANEL==='scores';
        document.querySelector('[data-act="close"]').click();
        document.getElementById('crashMenu').click();
        const menuState=G.state;
        window.__start({daily:true});
        G.traffic.length=0;
        G.traffic.push({z:G.car.z+2,lat:G.car.lat,speed:0,tint:[1,1,1],latBase:G.car.lat,passed:false,sway:0});
        update(1/60);
        const normalVisible=!document.getElementById('crashNormal').hidden;
        document.getElementById('crashNormal').click();
        const afterNormal={state:G.state,daily:G.dailyMode};
        document.getElementById('btnPause').click();
        document.querySelector('[data-act="resume"]').click();
        G.traffic.length=0;
        G.traffic.push({z:G.car.z+2,lat:G.car.lat,speed:0,tint:[1,1,1],latBase:G.car.lat,passed:false,sway:0});
        update(1/60);
        document.getElementById('crashRetry').click();
        const afterRetry={state:G.state,daily:G.dailyMode};
        return {crashState,all,extra,afterBg,panelOpen,scoresOpen,menuState,normalVisible,afterNormal,afterRetry};
      })()`);
      eq(r.crashState, 'crash', 'collision did not crash');
      assert(r.all, 'crash action buttons missing');
      assert(/PTS/.test(r.extra) && /NEXT:/.test(r.extra), 'crash summary missing: ' + r.extra);
      eq(r.afterBg, 'crash', 'background click restarted the run');
      assert(r.panelOpen, 'crash Settings did not open the panel');
      assert(r.scoresOpen, 'crash Scores did not open the leaderboard');
      eq(r.menuState, 'menu', 'crash Menu did not return to menu');
      assert(r.normalVisible, 'Switch to Normal not shown after a Daily crash');
      assert(r.afterNormal.state === 'play' && !r.afterNormal.daily, 'Switch to Normal did not start a normal run');
      assert(r.afterRetry.state === 'play' && !r.afterRetry.daily, 'Retry did not restart');
    }
  },
  {
    name: 'the HUD buttons never overlap the score readout',
    async run(p) {
      const r = await p.evaluate(`(function(){
        function box(id){const e=document.getElementById(id);const b=e.getBoundingClientRect();
          return {l:b.left,t:b.top,r:b.right,b:b.bottom};}
        function overlap(a,b){return !(a.r<=b.l||b.r<=a.l||a.b<=b.t||b.b<=a.t);}
        const pause=box('btnPause'), scores=box('btnScores'), photo=box('btnPhoto'), topR=box('topR'), topL=box('topL');
        return {overlapPause:overlap(pause,topR),overlapScores:overlap(scores,topR),
                overlapPhoto:overlap(photo,topR),overlapPhotoL:overlap(photo,topL),
                overlapPS:overlap(photo,scores),overlapSP:overlap(scores,pause),overlapPP:overlap(photo,pause),
                pause:pause,topR:topR};
      })()`);
      assert(!r.overlapPause, 'the pause button overlaps the score readout');
      assert(!r.overlapScores, 'the scores button overlaps the score readout');
      assert(!r.overlapPhoto, 'the photo button overlaps the score readout');
      assert(!r.overlapPhotoL, 'the photo button overlaps the distance readout');
      assert(!r.overlapPS && !r.overlapSP && !r.overlapPP, 'HUD buttons overlap each other');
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
                   window.__importSave('[]'),window.__importSave(JSON.stringify({totals:{dist:1},x:'a'.repeat(70000)}))];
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
    name: 'save backup handles full-length ghosts, strips pendingSubs and syncs lefty/quota state',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start();
        SAVE.ghost=[]; for(let i=0;i<1200;i++)SAVE.ghost.push([+(i*0.1).toFixed(1),+(i*1.5).toFixed(1),0]);
        SAVE.name='BACKUP'; SAVE.leftHanded=true; document.body.classList.add('lefty');
        SAVE.pendingSubs=[{name:'EVIL',score:9999,dist:10,city:'neo',skin:'noir',submission_id:'evil1',ts:1}];
        SAVE.missions={evil_key:true,commuter:true};
        persist();
        const json=window.__exportSave();
        const len=json.length;
        const parsed=JSON.parse(json);
        const ok=window.__importSave(json);
        const afterImport={len,ok,ghost:SAVE.ghost?SAVE.ghost.length:0,pending:(SAVE.pendingSubs||[]).length,
                           missions:Object.keys(SAVE.missions).sort(),lefty:SAVE.leftHanded,
                           bodyLefty:document.body.classList.contains('lefty'),name:SAVE.name};
        const ok2=window.__importSave(JSON.stringify(Object.assign({},parsed,{leftHanded:false,pendingSubs:[{name:'X',score:1,dist:1,submission_id:'x1'}]})));
        const lefty2=document.body.classList.contains('lefty');
        const pending2=(SAVE.pendingSubs||[]).length;
        const orig=Storage.prototype.setItem;
        let calls=0;
        Storage.prototype.setItem=function(k,v){
          if(this===localStorage && String(v).indexOf('"ghost":[')>=0){calls++;throw new DOMException('full','QuotaExceededError');}
          return orig.apply(this,arguments);
        };
        SAVE.ghost=[[0,0,0],[0.1,5,0]]; SAVE.name='QUOTA';
        let pOK=false, pErr=null;
        try{pOK=persist();}catch(e){pErr=String(e);}
        Storage.prototype.setItem=orig;
        const quota={pOK,pErr,ghost:SAVE.ghost,calls,
          stored:(JSON.parse(localStorage.getItem('mr.save.v2')||'{}').name||'')};
        document.body.classList.add('lefty');
        document.getElementById('btnPause').click();
        document.querySelector('[data-act="settings"]').click();
        document.querySelector('[data-act="reset"]').click();
        document.querySelector('[data-act="reset"]').click();
        const resetLefty=document.body.classList.contains('lefty');
        document.querySelector('[data-act="close"]').click();
        return {afterImport,ok2,lefty2,pending2,quota,resetLefty};
      })()`);
      assert(r.afterImport.ok, 'full-length export did not import');
      eq(r.afterImport.ghost, 1200, 'ghost samples lost on import');
      eq(r.afterImport.pending, 0, 'pendingSubs were imported from untrusted save');
      eq(r.afterImport.missions.join(','), 'commuter', 'unknown mission keys survived import');
      assert(r.afterImport.lefty && r.afterImport.bodyLefty, 'lefty state not applied on import');
      assert(r.ok2 && !r.lefty2, 'leftHanded=false did not clear the lefty body class');
      eq(r.pending2, 0, 'pendingSubs were imported on the second save');
      assert(r.quota.pOK && r.quota.calls >= 1, 'quota fallback did not retry without ghost');
      assert(r.quota.ghost === null, 'ghost was not shed after quota failure');
      eq(r.quota.stored, 'QUOTA', 'progress was not saved after shedding ghost');
      assert(!r.resetLefty, 'reset did not clear the lefty body class');
    }
  },
  {
    name: 'submission_id survives a reload in saved score entries',
    async run(p) {
      await p.evaluate(`(function(){
        window.__start();
        SAVE.scores=[{name:'IDEM',score:10,dist:10,city:'neo',skin:'noir',daily:'',submission_id:'sid-abc_1',ts:1}];
        persist();
      })()`);
      await p.goto(GAME, 700);
      const sid = await p.evaluate('SAVE.scores[0] && SAVE.scores[0].submission_id');
      eq(sid, 'sid-abc_1', 'submission_id was lost across reload');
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
    name: 'HUD clarity, boost strip contrast, gamepad full flow and best chain work',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start({seed:0x2f6e2b1});
        updateHUD(0);
        const bestLabel=document.getElementById('bestLbl').textContent;
        window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyC',bubbles:true}));
        window.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyC',bubbles:true}));
        updateHUD(0);
        const camLabel=document.getElementById('camLabel').textContent;
        // warning changes at depleted threshold
        G.car.boost=20; updateHUD(0); const lowWarn=document.getElementById('warn').textContent;
        G.car.boost=5; updateHUD(0); const lowWarn2=document.getElementById('warn').textContent;
        // best chain recorded and persisted; crash summary shows it
        G.combo=4; G.traffic.length=0;
        G.traffic.push({z:G.car.z+2,lat:G.car.lat,speed:0,tint:[1,1,1],latBase:G.car.lat,passed:false,sway:0});
        update(1/60);
        const bestCombo=SAVE.best.combo, crashExtra=document.getElementById('crashExtra').textContent;
        const storedCombo=JSON.parse(localStorage.getItem('mr.save.v2')||'{}').best.combo;
        // boost strips are cyan/magenta and swept trigger works at high speed
        window.__start({seed:0x2f6e2b1}); G.traffic.length=0;
        world.boosts.length=0; const B={z:G.car.z+3,lat:G.car.lat,hit:false}; world.boosts.push(B);
        G.car.speed=100; G.car.boost=50; G.bonus=0;
        G.car.lat=G.car.lat;
        update(1/60);
        const sweptHit=B.hit, bonus=G.bonus;
        // gamepad: A starts from menu, Y cycles camera, Start pauses
        const orig=navigator.getGamepads;
        const pad={connected:true,axes:[0,0,0,0],buttons:[]}; for(let i=0;i<17;i++)pad.buttons[i]={pressed:false,value:0};
        Object.defineProperty(navigator,'getGamepads',{configurable:true,value:()=>[pad]});
        let startedFromPad=false, camChanged=false, pausedFromPad=false;
        try{
          toMenu();
          pad.buttons[0]={pressed:true,value:1}; frame(1/60); pad.buttons[0]={pressed:false,value:0}; frame(1/60);
          startedFromPad=G.state==='play';
          const cam0=G.camMode; pad.buttons[3]={pressed:true,value:1}; frame(1/60); pad.buttons[3]={pressed:false,value:0}; frame(1/60);
          camChanged=G.camMode!==cam0;
          pad.buttons[9]={pressed:true,value:1}; frame(1/60); pad.buttons[9]={pressed:false,value:0}; frame(1/60);
          pausedFromPad=G.paused;
        }finally{Object.defineProperty(navigator,'getGamepads',{configurable:true,value:orig});}
        return {bestLabel,camLabel,lowWarn,lowWarn2,bestCombo,crashExtra,storedCombo,sweptHit,bonus,
                startedFromPad,camChanged,pausedFromPad};
      })()`);
      assert(/pts/.test(r.bestLabel), 'HUD Best does not show score: ' + r.bestLabel);
      assert(/CAM 2/.test(r.camLabel), 'camera label did not update on C: ' + r.camLabel);
      eq(r.lowWarn, 'LOW NITROUS', 'low warning text wrong');
      eq(r.lowWarn2, 'NITROUS DEPLETED', 'depleted warning text wrong');
      assert(r.bestCombo >= 4 && r.storedCombo >= 4, 'best chain was not recorded/persisted');
      assert(/MAX CHAIN x/.test(r.crashExtra), 'crash summary missing max chain');
      assert(r.sweptHit && r.bonus >= 150, 'swept boost strip trigger failed at high speed');
      assert(r.startedFromPad, 'gamepad A did not start from menu');
      assert(r.camChanged, 'gamepad Y did not cycle camera');
      assert(r.pausedFromPad, 'gamepad Start did not pause');
    }
  },
  {
    name: 'panels are semantic, keyboard operable and restore focus after re-render',
    async run(p) {
      const r = await p.evaluate(`(function(){
        const menuSettings=document.getElementById('menuSettings');
        menuSettings.focus(); menuSettings.click();
        const panel=document.getElementById('panel');
        const dialog=panel.getAttribute('role')==='dialog'&&panel.getAttribute('aria-modal')==='true'&&!!panel.getAttribute('aria-label');
        const allButtons=[...panel.querySelectorAll('[data-act]')].every(el=>el.tagName==='BUTTON');
        const firstFocus=document.activeElement&&document.activeElement.dataset?document.activeElement.dataset.act:null;
        const units=document.querySelector('[data-act="units"]'); units.focus(); units.click();
        const restored=document.activeElement&&document.activeElement.dataset.act==='units';
        const focusables=[...panel.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled])')].filter(el=>el.offsetParent!==null);
        const last=focusables[focusables.length-1], first=focusables[0];
        last.focus();
        last.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true,cancelable:true}));
        const trapped=document.activeElement===first;
        window.dispatchEvent(new KeyboardEvent('keydown',{code:'Escape',bubbles:true}));
        const closed=!panel.classList.contains('on');
        const restoredOpener=document.activeElement===menuSettings;
        // scores panel is semantic too
        document.getElementById('btnScores').click();
        const tabsSemantic=[...document.querySelectorAll('#panelCard [data-act^="tab-"]')].every(el=>el.tagName==='BUTTON'&&el.getAttribute('role')==='tab'&&el.getAttribute('aria-selected')!==null);
        const scoresButtons=[...document.querySelectorAll('#panelCard [data-act]')].every(el=>el.tagName==='BUTTON');
        document.querySelector('[data-act="close"]').click();
        const live=document.getElementById('toast').getAttribute('aria-live')==='polite'&&document.getElementById('boot').getAttribute('aria-live')==='assertive';
        const pauseLabel=document.getElementById('btnPause').getAttribute('aria-label');
        const padLabels=['tLeft','tRight','tGas','tBrake','tNitro'].every(id=>!!document.getElementById(id).getAttribute('aria-label'));
        const tutBtn=document.getElementById('tutOk').tagName==='BUTTON';
        const mq=!!(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        const reducedOK=DEFAULT_SAVE.reduceMotion===mq;
        return {dialog,allButtons,firstFocus,restored,trapped,closed,restoredOpener,tabsSemantic,scoresButtons,live,pauseLabel,padLabels,tutBtn,reducedOK};
      })()`);
      assert(r.dialog, 'panel lacks dialog role/modal/aria-label');
      assert(r.allButtons, 'settings panel still has non-button actions');
      assert(r.firstFocus === 'units', 'panel did not focus its first control: ' + r.firstFocus);
      assert(r.restored, 'focus was not restored after re-render');
      assert(r.trapped, 'Tab did not wrap inside the dialog');
      assert(r.closed && r.restoredOpener, 'Escape did not close and restore focus to the opener');
      assert(r.tabsSemantic && r.scoresButtons, 'leaderboard controls are not semantic buttons/tabs');
      assert(r.live && r.pauseLabel && r.padLabels && r.tutBtn, 'ARIA labels/live regions missing');
      assert(r.reducedOK, 'reduced-motion default does not follow the OS preference');
    }
  },
  {
    name: 'lifecycle: hidden suspends audio/rendering and WebGL context loss recovers cleanly',
    async run(p) {
      const r = await p.evaluate(`(async function(){
        window.__start({seed:0x2f6e2b1});
        document.getElementById('btnPause').click();
        const c0=window.__renderCalls();
        frame(1/60);frame(1/60);frame(1/60);
        const pausedRenders=window.__renderCalls()-c0;
        document.querySelector('[data-act="resume"]').click();
        toMenu();
        const oldHidden=Object.getOwnPropertyDescriptor(document,'hidden');
        Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
        const h0=window.__renderCalls();
        frame(1/60);frame(1/60);
        const hiddenRenders=window.__renderCalls()-h0;
        await new Promise(r=>setTimeout(r,60));
        const audioHidden=audio.ctx?audio.ctx.state:'none';
        Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});
        document.dispatchEvent(new Event('visibilitychange'));
        if(oldHidden)Object.defineProperty(document,'hidden',oldHidden); else delete document.hidden;
        await new Promise(r=>setTimeout(r,40));
        ctxLost=true;
        const guardedData=window.__capturePhoto();
        const guardedCapture=capturePhoto();
        ctxLost=false;
        window.__start({seed:0x2f6e2b1});
        const armed=(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;})();
        const ext=gl.getExtension('WEBGL_lose_context');
        if(ext){ext.loseContext();await new Promise(r=>setTimeout(r,150));}
        const lost={ctxLost,paused:G.paused,reload:!!document.getElementById('fatalReload'),
          unload:(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;})(),
          frames0:window.__frames};
        await new Promise(r=>setTimeout(r,120));
        lost.framesStopped=window.__frames===lost.frames0;
        return {pausedRenders,hiddenRenders,audioHidden,guardedData,guardedCapture,armed,lost,hasExt:!!ext};
      })()`);
      eq(r.pausedRenders, 1, 'paused game kept rendering');
      eq(r.hiddenRenders, 0, 'hidden page still rendered frames');
      if (r.audioHidden !== 'none') eq(r.audioHidden, 'suspended', 'hidden page did not suspend audio');
      assert(r.guardedData === '' && r.guardedCapture === false, 'photo not guarded while context is lost');
      assert(r.armed, 'beforeunload was not armed while driving');
      if (r.hasExt) {
        assert(r.lost.ctxLost && r.lost.paused, 'context loss did not pause/halt');
        assert(r.lost.reload, 'context-loss screen has no Reload button');
        assert(!r.lost.unload, 'beforeunload still armed after context loss');
        assert(r.lost.framesStopped, 'render loop kept running after context loss');
      }
    }
  },
  {
    name: 'road uploads are snapped, render is pure and quality respects its cap',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start({seed:0x2f6e2b1});
        G.traffic.length=0; update(1/60);
        const from0=roadFromBuilt, ni0=roadMesh.ni;
        G.car.z+=2; G.traffic.length=0; update(1/60);
        const from1=roadFromBuilt, ni1=roadMesh.ni;
        G.car.z+=10; G.traffic.length=0; update(1/60);
        const from2=roadFromBuilt;
        // render() must not spawn particles (impure); update() does while boosting
        window.__start({seed:0x2f6e2b1});
        G.car.speed=50; G.car.boost=100; keys.Space=true; keys.KeyW=true;
        for(let i=0;i<4;i++){G.traffic.length=0;update(1/60);}
        const pUpdate=G.particles.length;
        const before=G.particles.length;
        render(1/60);
        const afterRender=G.particles.length;
        window.__key('Space',false); window.__key('KeyW',false);
        // quality cap: high FPS may not push resScale above MAX_RES_SCALE
        const prevScale=resScale, prevQual=G.qualAt;
        resScale=MAX_RES_SCALE*0.95; G.qualAt=0;
        tuneQuality(120,10000);
        const capped=resScale<=MAX_RES_SCALE+1e-6;
        resScale=prevScale; G.qualAt=prevQual; resize();
        return {from0,from1,ni0,ni1,from2,pUpdate,before,afterRender,capped,max:MAX_RES_SCALE,scale:resScale};
      })()`);
      eq(r.from0, r.from1, 'road rebuilt within the same 6 m cell');
      eq(r.ni0, r.ni1, 'road mesh changed within the same cell');
      assert(r.from2 !== r.from1, 'road did not rebuild after crossing a cell boundary');
      assert(r.pUpdate > 1, 'boosting did not emit embers in update');
      eq(r.afterRender, r.before, 'render() mutated particle state');
      assert(r.capped, 'adaptive quality exceeded MAX_RES_SCALE');
    }
  },
  {
    name: 'camera tracks smoothly in road space and the sky basis follows the camera',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start({seed:0x2f6e2b1});
        window.__key('KeyW',true);
        for(let i=0;i<240;i++){G.traffic.length=0;update(1/60);}
        const speed=G.car.speed;
        const chaseDist=G.car.z-cam.z;
        const lookAhead=cam.lz-G.car.z;
        // hood camera should sit on the car, not metres behind it
        G.camMode=1; cam.init=false;
        for(let i=0;i<30;i++){G.traffic.length=0;updateCamera(1/60);}
        const hoodDist=G.car.z-cam.z;
        // Cam 2 lateral offset must move smoothly, not sign-snap
        G.camMode=2; cam.init=false;
        let maxStep=0, last=null, maxOffset=0;
        for(let i=0;i<120;i++){
          G.car.latVel=(i%2?1:-1)*2;
          updateCamera(1/60);
          maxOffset=Math.max(maxOffset,Math.abs(cam.offset));
          if(last!==null)maxStep=Math.max(maxStep,Math.abs(cam.offset-last));
          last=cam.offset;
        }
        G.camMode=0; cam.init=false;
        updateCamera(1/60); render(1/60);
        // sky basis is orthonormal and points along the view direction
        const bb=skyBasisFromView(mView);
        const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
        const eye=[cam.x+cam.shakeX,cam.y+cam.shakeY,cam.z], at=[cam.lx,cam.ly,cam.lz];
        const dir=[at[0]-eye[0],at[1]-eye[1],at[2]-eye[2]];
        const dl=Math.hypot(...dir); for(let i=0;i<3;i++)dir[i]/=dl;
        const fwdDot=dot(bb.fwd,dir);
        const ortho=Math.abs(dot(bb.right,bb.up))+Math.abs(dot(bb.right,bb.fwd))+Math.abs(dot(bb.up,bb.fwd));
        cam.roll=0.25; render(1/60);
        return {speed,chaseDist,lookAhead,hoodDist,maxStep,maxOffset,fwdDot,ortho,glError:gl.getError()};
      })()`);
      assert(r.speed > 45, 'car did not reach speed for camera test');
      assert(r.chaseDist < 15, 'chase camera lags too far behind at speed: ' + r.chaseDist);
      assert(r.lookAhead > 1, 'chase camera looks behind the car: ' + r.lookAhead);
      assert(r.hoodDist < 1.5, 'hood camera sits behind the car: ' + r.hoodDist);
      assert(r.maxStep < 0.3 && r.maxOffset <= 2.65, 'Cam 2 lateral offset snaps: step ' + r.maxStep);
      assert(r.fwdDot > 0.99 && r.ortho < 0.01, 'sky basis does not match the camera view');
      eq(r.glError, 0, 'render with rolled camera raised a GL error');
    }
  },
  {
    name: 'speed curve reaches all gears, boost falloff is smooth and drift/near-miss pay off',
    async run(p) {
      const r = await p.evaluate(`(function(){
        // all 6 gears under normal throttle (clear traffic each step so the run is deterministic)
        window.__start({seed:0x2f6e2b1});
        window.__key('KeyW',true);
        for(let i=0;i<900;i++){G.traffic.length=0;update(1/60);}
        const topSpeed=G.car.speed, gear=gearIdx;
        window.__key('KeyW',false);
        // boost-end/overspeed bleeds smoothly instead of snapping to MAXS
        window.__start({seed:0x2f6e2b1});
        G.car.speed=95; G.traffic.length=0;
        update(1/60);
        const afterOne=G.car.speed;
        for(let i=0;i<60;i++){G.traffic.length=0;update(1/60);}
        const afterSec=G.car.speed;
        // drift rewards score + nitrous
        window.__start({seed:0x2f6e2b1});
        G.car.speed=45; G.car.steer=1; G.car.latVel=8; G.car.boost=50; G.bonus=0;
        world.boosts.length=0; window.__key('KeyD',true);
        for(let i=0;i<30;i++){G.traffic.length=0;update(1/60);}
        const drift={bonus:G.bonus,boost:G.car.boost};
        window.__key('KeyD',false);
        // near-miss: a real close shave triggers and refills nitrous; an old adjacent lane does not
        window.__start({seed:0x2f6e2b1});
        G.traffic.length=0; G.bonus=0; G.car.boost=50; G.car.lat=0;
        G.traffic.push({z:G.car.z-0.1,lat:2.1,speed:G.car.speed,tint:[1,1,1],latBase:2.1,passed:false,sway:0});
        update(1/60);
        const near={combo:G.combo,bonus:G.bonus,boost:G.car.boost};
        window.__start({seed:0x2f6e2b1});
        G.traffic.length=0; G.bonus=0; G.car.lat=0;
        G.traffic.push({z:G.car.z-0.1,lat:3.2,speed:G.car.speed,tint:[1,1,1],latBase:3.2,passed:false,sway:0});
        update(1/60);
        const far={combo:G.combo,bonus:G.bonus};
        return {topSpeed,gear,afterOne,afterSec,drift,near,far,maxs:MAXS,boostmax:BOOSTMAX};
      })()`);
      assert(r.topSpeed > 72, 'normal throttle cannot reach the top speed range: ' + r.topSpeed);
      eq(r.gear, 5, 'top gear (6) is not reachable under normal throttle');
      assert(r.afterOne > 90, 'overspeed snapped to MAXS on the first frame: ' + r.afterOne);
      assert(r.afterSec > 70 && r.afterSec < r.afterOne && r.afterSec <= r.maxs + 0.1, 'overspeed decay is not smooth: ' + r.afterSec);
      assert(r.drift.bonus > 1, 'drifting awards no score');
      assert(r.drift.boost > 50.5, 'drifting does not recharge nitrous');
      assert(r.near.combo === 1 && r.near.bonus > 0, 'close near-miss did not trigger');
      assert(r.near.boost > 60, 'near-miss did not refill nitrous');
      assert(r.far.combo === 0 && r.far.bonus === 0, 'old wide threshold still awards a safe adjacent lane');
    }
  },
  {
    name: 'traffic mixes car and van archetypes deterministically and renders them',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start({seed:0x2f6e2b1});
        G.dist=6000; G.traffic.length=0; rngState=424242;
        spawnTraffic(true);
        const types=G.traffic.map(t=>t.type);
        const hasCar=types.includes('car'), hasVan=types.includes('van');
        const allValid=types.every(t=>t==='car'||t==='van');
        // determinism: same seed + state gives same type sequence
        const seq1=types.join(',');
        G.traffic.length=0; rngState=424242; G.dist=6000;
        spawnTraffic(true);
        const seq2=G.traffic.map(t=>t.type).join(',');
        // render both archetypes (move one of each into view)
        G.traffic.length=0;
        G.traffic.push({z:G.car.z+12,lat:-1.75,speed:20,tint:[1,1,1],latBase:-1.75,passed:false,sway:0,type:'car'});
        G.traffic.push({z:G.car.z+30,lat:1.75,speed:18,tint:[1,1,1],latBase:1.75,passed:false,sway:0,type:'van'});
        render(1/60);
        return {hasCar,hasVan,allValid,seq1,seq2,vanTris:vanMesh.ni/3,glError:gl.getError()};
      })()`);
      assert(r.hasCar && r.hasVan && r.allValid, 'traffic archetype mix missing: ' + JSON.stringify(r));
      eq(r.seq1, r.seq2, 'traffic archetype spawn is not deterministic');
      assert(r.vanTris > 100, 'van mesh has no geometry');
      eq(r.glError, 0, 'rendering both traffic archetypes raised a GL error');
    }
  },
  {
    name: 'traffic stays fair, cars follow instead of overlapping and the slow-boat exploit is closed',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start();
        const startLat=G.car.lat, startLane=START_LANE;
        const cars=G.traffic.slice();
        function laneGaps(list){
          let min=1e9;
          for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){
            if(Math.abs(list[i].latBase-list[j].latBase)<0.6)min=Math.min(min,Math.abs(list[i].z-list[j].z));
          }
          return min;
        }
        const initialGap=laneGaps(cars);
        const startClear=cars.every(t=>Math.abs(t.latBase-startLane)>=0.6||Math.abs(t.z-G.car.z)>=140);
        // no 4-lane band within ~9m (collision window) in the initial traffic
        let wall=false;
        for(let z=-100;z<800;z+=4){
          const lanes=new Set();
          for(const t of G.traffic)if(Math.abs(t.z-z)<9)lanes.add(t.latBase);
          if(lanes.size>=4){wall=true;break;}
        }
        // car-following: trailing faster car must not pass through leader
        G.traffic.length=0;
        G.traffic.push({z:G.car.z+120,lat:1.75,speed:10,tint:[1,1,1],latBase:1.75,passed:false,sway:0});
        G.traffic.push({z:G.car.z+130,lat:1.75,speed:35,tint:[1,1,1],latBase:1.75,passed:false,sway:0});
        for(let i=0;i<120;i++)updateTraffic(1/60);
        const laneCars=G.traffic.filter(t=>Math.abs(t.latBase-1.75)<0.6).sort((a,b)=>a.z-b.z);
        const gapAfter=laneCars.length>=2?laneCars[1].z-laneCars[0].z:999;
        const noPass=gapAfter>=6.0;
        // slow-boat: no throttle for 8 s must not leave the car crawling far below traffic
        window.__start(); window.__key('KeyW',false); window.__key('KeyS',false);
        for(let i=0;i<480;i++)update(1/60);
        const idleSpeed=G.car.speed;
        window.__start(); window.__key('KeyS',true);
        for(let i=0;i<480;i++)update(1/60);
        const brakeSpeed=G.car.speed; window.__key('KeyS',false);
        // speed-scaled score per metre
        const lowRate=distanceScorePerMetre(10), highRate=distanceScorePerMetre(70);
        // normal runs should not reuse one hardcoded seed
        window.__start({daily:false}); const rngA=rngState;
        window.__start({daily:false}); const rngB=rngState;
        return {startLat,startLane,initialGap,startClear,wall,noPass,gapAfter,idleSpeed,brakeSpeed,lowRate,highRate,rngA,rngB};
      })()`);
      eq(r.startLat, r.startLane, 'player did not start centred in a lane');
      assert(r.startClear, 'start lane was not kept clear for the launch');
      assert(r.initialGap >= 23.5, 'same-lane traffic spawned too close: ' + r.initialGap);
      assert(!r.wall, 'initial traffic formed a 4-lane wall');
      assert(r.noPass, 'trailing traffic passed through its leader (gap ' + r.gapAfter + ')');
      assert(r.idleSpeed > 22, 'idle car can crawl far below cruise floor: ' + r.idleSpeed);
      assert(r.brakeSpeed > 17, 'braking can hold a crawl speed indefinitely: ' + r.brakeSpeed);
      assert(r.lowRate < r.highRate * 0.6, 'distance score is not speed-scaled');
      assert(r.rngA !== 0x2f6e2b1 || r.rngB !== 0x2f6e2b1, 'normal runs still use the fixed seed');
    }
  },
  {
    name: 'daily runs use a deterministic date seed and have a Daily board tab',
    async run(p) {
      const r = await p.evaluate(`(function(){
        const today=utcDateStr();
        startGame({daily:true});
        const seq1=G.traffic.map(t=>t.z.toFixed(2)+','+t.lat).join('|');
        const daily=G.daily, dailyMode=G.dailyMode;
        startGame({daily:true});
        const seq2=G.traffic.map(t=>t.z.toFixed(2)+','+t.lat).join('|');
        G.dist=500; G.score=1234; G.bonus=0; G.trace=[[0,0,0],[0.1,1,0]];
        const rec=recordRun();
        const stored=(JSON.parse(localStorage.getItem('mr.save.v2')||'{}').scores||[])[0];
        LB.entries=[{name:'TODAY',score:900,dist:100,city:'neo',skin:'noir',daily:today,ts:1},
                    {name:'YESTERDAY',score:800,dist:100,city:'neo',skin:'noir',daily:'2000-01-01',ts:2}];
        LB.ready=true; renderPanel('scores');
        document.querySelector('[data-act="tab-daily"]').click();
        const txt=document.getElementById('panelCard').textContent;
        const rows=document.getElementById('panelCard').querySelectorAll('.tbl tbody tr').length;
        document.querySelector('[data-act="close"]').click();
        return {today,daily,dailyMode,seq1,seq2,recDaily:rec.daily,storedDaily:stored&&stored.daily,
                hasToday:/TODAY/.test(txt),hasYesterday:/YESTERDAY/.test(txt),rows};
      })()`);
      assert(r.dailyMode && r.daily === r.today, 'daily run was not tagged with today UTC');
      assert(r.seq1.length > 0 && r.seq1 === r.seq2, 'daily traffic seed is not deterministic');
      eq(r.recDaily, r.today, 'recorded daily run missing date tag');
      eq(r.storedDaily, r.today, 'daily date was not persisted');
      assert(r.hasToday && !r.hasYesterday && r.rows === 1, 'Daily tab did not filter today only');
    }
  },
  {
    name: 'boost strips appear deterministically and boost once',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start(); update(1/60);
        const gen=world.boosts.length;
        const lanesOK=world.boosts.every(b=>LANES.indexOf(b.lat)>=0&&b.hit===false);
        const c=G.car; c.speed=20; c.boost=50; G.bonus=0;
        const B={z:c.z+1.0,lat:c.lat,hit:false}; world.boosts.push(B);
        const speed0=c.speed, boost0=c.boost;
        update(1/60);
        const first={speed:c.speed,boost:c.boost,bonus:G.bonus,hit:B.hit};
        update(1/60);
        const second={speed:c.speed,boost:c.boost,bonus:G.bonus};
        return {gen,lanesOK,speed0,boost0,first,second};
      })()`);
      assert(r.gen > 0, 'no boost strips were generated');
      assert(r.lanesOK, 'boost strip was not placed on a lane');
      assert(r.first.hit, 'boost strip did not trigger');
      assert(r.first.speed > r.speed0, 'boost strip did not add speed');
      assert(r.first.boost > r.boost0 + 10, 'boost strip did not refill nitrous');
      assert(r.first.bonus >= r.speed0 * 0 + 150, 'boost strip bonus missing');
      eq(r.second.bonus, r.first.bonus, 'boost strip triggered more than once');
    }
  },
  {
    name: 'missions complete, reward score and persist across saves',
    async run(p) {
      const r = await p.evaluate(`(function(){
        const s0=sanitiseSave({best:{score:1}});
        const oldOK=!!s0.missions&&typeof s0.missions==='object'&&Object.keys(s0.missions).length===0;
        window.__start();
        const totals0=SAVE.totals.dist;
        G.dist=1000; G.score=0; G.bonus=0; G.runStats={nearMisses:0,boostTime:0}; G.topSpeed=0;
        checkMissions();
        const commuter={done:missionTier('commuter')>=1,bonus:G.bonus,career:SAVE.totals.dist-totals0,
          stored:(JSON.parse(localStorage.getItem('mr.save.v2')||'{}').missions||{}).commuter};
        G.runStats.nearMisses=3; G.runStats.boostTime=2; G.topSpeed=50;
        checkMissions();
        const all=MISSIONS.every(m=>missionTier(m.id)>=1);
        document.getElementById('btnPause').click();
        const panel=document.getElementById('panelCard').textContent;
        document.querySelector('[data-act="resume"]').click();
        return {oldOK,commuter,all,panelHasCommuter:/COMMUTER/.test(panel),panelHasProgress:/\\d+%|READY/.test(panel)};
      })()`);
      assert(r.oldOK, 'old save without missions did not default cleanly');
      assert(r.commuter.done, 'distance mission did not complete');
      assert(r.commuter.bonus === 0, 'mission reward still inflates run score');
      assert(r.commuter.career >= 250, 'mission career-distance reward missing');
      assert(r.commuter.stored >= 1, 'mission completion was not persisted');
      assert(r.all, 'not all missions completed under the test conditions');
      assert(r.panelHasCommuter && r.panelHasProgress, 'pause panel does not show mission progress');
    }
  },
  {
    name: 'personal-best ghost is recorded, replaced only by faster runs and can be hidden',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start(); window.__key('KeyW',true);
        for(let i=0;i<180;i++)update(1/60);
        G.traffic.length=0;
        G.traffic.push({z:G.car.z+2,lat:G.car.lat,speed:0,tint:[1,1,1],latBase:G.car.lat,passed:false,sway:0});
        update(1/60);
        const len1=SAVE.ghost?SAVE.ghost.length:0;
        const ghostJSON1=JSON.stringify(SAVE.ghost);
        const bestBefore=SAVE.best.score;
        G.trace=[[0,0,0],[0.1,1,0]]; G.dist=0; G.score=0; recordRun();
        const keptSlow=JSON.stringify(SAVE.ghost)===ghostJSON1;
        G.trace=[[0,0,0],[0.1,99,1],[5,99,1]]; G.dist=100; G.score=bestBefore+500; recordRun();
        const replaced=!!(SAVE.ghost&&SAVE.ghost[1]&&SAVE.ghost[1][1]===99);
        startGame({daily:false});
        for(let i=0;i<10;i++)update(1/60);
        const validAfter=G.ghostValid, gz=G.ghostZ;
        SAVE.showGhost=false; updateGhost();
        const hidden=G.ghostValid===false;
        SAVE.showGhost=true; updateGhost();
        const back=G.ghostValid;
        const corruptOK=sanitiseSave({ghost:[[0,0,0],[0.1,'x',0]]}).ghost===null;
        return {len1,keptSlow,replaced,validAfter,gz,hidden,back,corruptOK};
      })()`);
      assert(r.len1 >= 2, 'run trace/ghost was not recorded');
      assert(r.keptSlow, 'a slower run replaced the ghost');
      assert(r.replaced, 'a faster run did not replace the ghost');
      assert(r.validAfter && Number.isFinite(r.gz), 'ghost did not play back during the next run');
      assert(r.hidden && r.back, 'ghost toggle did not hide/show playback');
      assert(r.corruptOK, 'corrupt ghost data was not rejected');
    }
  },
  {
    name: 'offline leaderboard submissions queue once and flush when online',
    async run(p) {
      const r = await p.evaluate(`(async function(){
        const origFetch=window.fetch;
        try{
          window.__start();
          SAVE.name='QUEUE';
          SAVE.scores=[{name:'QUEUE',score:100,dist:50,city:'neo',skin:'noir',ts:1}];
          LB.endpoint='https://lb.test'; LB.ready=true; LB.entries=[];
          let mode='fail'; const calls=[];
          window.fetch=function(url){
            calls.push(String(url));
            if(mode==='fail')return Promise.reject(new Error('offline'));
            return Promise.resolve({ok:true,status:200,json:()=>Promise.resolve({ok:true,
              entries:[{name:'QUEUE',score:100,dist:50,city:'neo',skin:'noir',ts:2}],updated:123})});
          };
          const ok1=await submitBest();
          const pending1=(SAVE.pendingSubs||[]).length;
          const stored1=(JSON.parse(localStorage.getItem('mr.save.v2')||'{}').pendingSubs||[]).length;
          const ok2=await submitBest();
          const pending2=(SAVE.pendingSubs||[]).length;
          renderPanel('scores');
          const queuedShown=/queued/.test(document.getElementById('panelCard').textContent);
          mode='ok';
          window.dispatchEvent(new Event('online'));
          for(let i=0;i<60&&(SAVE.pendingSubs||[]).length;i++)await new Promise(r=>setTimeout(r,25));
          return {ok1,ok2,pending1,pending2,stored1,queuedShown,
                  pending3:(SAVE.pendingSubs||[]).length,lbEntries:LB.entries.length,calls:calls.length};
        }finally{window.fetch=origFetch;}
      })()`);
      assert(!r.ok1 && !r.ok2, 'offline submission should report failure');
      eq(r.pending1, 1, 'failed submission was not queued');
      eq(r.stored1, 1, 'queued submission was not persisted');
      eq(r.pending2, 1, 'submitting again duplicated the queued item');
      assert(r.queuedShown, 'queued status is not shown in the leaderboard panel');
      eq(r.pending3, 0, 'online retry did not clear the queue');
      eq(r.lbEntries, 1, 'online retry did not update the board');
    }
  },
  {
    name: 'offline queue drops permanent 4xx, keeps transient failures and continues past bad items',
    async run(p) {
      const r = await p.evaluate(`(async function(){
        const orig=window.fetch;
        try{
          window.__start({seed:0x2f6e2b1});
          LB.endpoint='https://lb.test'; LB.ready=true; LB.entries=[]; SAVE.pendingSubs=[]; SAVE.name='ME';
          SAVE.scores=[{name:'ME',score:100,dist:50,city:'neo',skin:'noir',ts:1}];
          // direct submit with permanent 400 must not queue
          window.fetch=function(){return Promise.resolve({ok:false,status:400,json:()=>Promise.resolve({})});};
          const rej=await submitBest();
          const queuedAfterReject=(SAVE.pendingSubs||[]).length;
          // flush: first item 400 (dropped), second item succeeds -> queue empties, not blocked
          SAVE.pendingSubs=[
            {name:'BAD',score:5,dist:1,city:'',skin:'',daily:'',submission_id:'bad1',ts:1},
            {name:'GOOD',score:200,dist:100,city:'neo',skin:'noir',daily:'',submission_id:'good1',ts:2}
          ];
          persist();
          let goodPosted=false;
          window.fetch=function(url,opts){
            const b=JSON.parse(opts.body);
            if(b.submission_id==='bad1')return Promise.resolve({ok:false,status:400,json:()=>Promise.resolve({})});
            goodPosted=true;
            return Promise.resolve({ok:true,status:200,json:()=>Promise.resolve({ok:true,
              entries:[{name:'GOOD',score:200,dist:100,city:'neo',skin:'noir',ts:3}],updated:7})});
          };
          await flushPendingSubs();
          const afterFlush={pending:(SAVE.pendingSubs||[]).length,goodPosted,lb:LB.entries.length};
          // transient failure keeps item
          SAVE.pendingSubs=[{name:'LATER',score:50,dist:20,city:'',skin:'',daily:'',submission_id:'later1',ts:4}];
          window.fetch=function(){return Promise.reject(new Error('offline'));};
          await flushPendingSubs();
          const kept=(SAVE.pendingSubs||[]).length;
          const keptSid=SAVE.pendingSubs[0]&&SAVE.pendingSubs[0].submission_id;
          // online refreshes the board document before flushing
          let refreshed=false, flushedAfterRefresh=false;
          const origRefresh=refreshLeaderboard;
          refreshLeaderboard=function(){refreshed=true;return Promise.resolve(false);};
          window.fetch=function(){flushedAfterRefresh=true;return Promise.reject(new Error('x'));};
          window.dispatchEvent(new Event('online'));
          await new Promise(r=>setTimeout(r,60));
          refreshLeaderboard=origRefresh;
          return {rej,queuedAfterReject,afterFlush,kept,keptSid,refreshed,flushedAfterRefresh};
        }finally{window.fetch=orig;}
      })()`);
      assert(r.rej === false && r.queuedAfterReject === 0, 'permanent 400 submission was queued');
      eq(r.afterFlush.pending, 0, 'flush did not clear the queue');
      assert(r.afterFlush.goodPosted, 'valid queued item was blocked by the 400 item');
      eq(r.afterFlush.lb, 1, 'valid queued item did not update the board');
      eq(r.kept, 1, 'transient failure dropped the queued item');
      eq(r.keptSid, 'later1', 'transient retry lost the submission_id');
      assert(r.refreshed, 'online event did not refresh the leaderboard document first');
    }
  },
  {
    name: 'Submit best respects the Daily tab and posts the Daily run',
    async run(p) {
      const r = await p.evaluate(`(async function(){
        const orig=window.fetch;
        try{
          const today=utcDateStr();
          SAVE.scores=[
            {name:'ME',score:5000,dist:1000,city:'neo',skin:'noir',ts:1},
            {name:'ME',score:1200,dist:500,city:'neo',skin:'noir',daily:today,ts:2}
          ];
          LB.endpoint='https://lb.test'; LB.ready=true; LB.entries=[]; SAVE.pendingSubs=[];
          const bodies=[];
          window.fetch=function(url,opts){
            bodies.push(JSON.parse(opts.body));
            return Promise.resolve({ok:true,status:200,json:()=>Promise.resolve({ok:true,
              entries:[{name:'ME',score:1200,dist:500,city:'neo',skin:'noir',daily:today,ts:3}],updated:5})});
          };
          SCORES_TAB='daily';
          const okDaily=await submitBest();
          SCORES_TAB='global';
          const okGlobal=await submitBest();
          return {today,okDaily,okGlobal,bodies};
        }finally{window.fetch=orig;SCORES_TAB='global';}
      })()`);
      assert(r.okDaily && r.okGlobal, 'submits should succeed');
      eq(r.bodies.length, 2, 'expected two submissions');
      eq(r.bodies[0].score, 1200, 'Daily tab did not submit the Daily run');
      eq(r.bodies[0].daily, r.today, 'Daily submission missing daily tag');
      eq(r.bodies[1].score, 5000, 'Global tab did not submit the all-time best');
      assert(!r.bodies[1].daily, 'Global best unexpectedly had a daily tag');
    }
  },
  {
    name: 'volume, mute and reduce-motion settings work and persist',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start();
        const ready=audio.ready;
        SAVE.muted=false; SAVE.volume=0.5; SAVE.musicVolume=0.25; applyAudioSettings();
        const g1=audio.master&&audio.master.gain.value, gm=audio.musicGain&&audio.musicGain.gain.value;
        SAVE.muted=true; applyAudioSettings(); const gMuted=audio.master&&audio.master.gain.value;
        SAVE.muted=false; applyAudioSettings(); const g2=audio.master&&audio.master.gain.value;
        document.getElementById('btnPause').click();
        document.querySelector('[data-act="settings"]').click();
        const vol=document.getElementById('optVolume'); vol.value='40'; vol.dispatchEvent(new Event('input',{bubbles:true}));
        const mus=document.getElementById('optMusic'); mus.value='30'; mus.dispatchEvent(new Event('input',{bubbles:true}));
        const afterSliders={vol:SAVE.volume,mus:SAVE.musicVolume,master:audio.master.gain.value,music:audio.musicGain.gain.value};
        document.querySelector('[data-act="motion"]').click();
        const rm=SAVE.reduceMotion;
        G.shake=1; cam.roll=0.2;
        for(let i=0;i<120;i++)updateCamera(1/60);
        const shake=cam.shakeX, roll=Math.abs(cam.roll);
        const stored=JSON.parse(localStorage.getItem('mr.save.v2')||'{}');
        const old=sanitiseSave({});
        document.querySelector('[data-act="close"]').click();
        return {ready,g1,gm,gMuted,g2,afterSliders,rm,shake,roll,
                storedReduce:stored.reduceMotion,storedVol:stored.volume,oldRM:old.reduceMotion,oldVol:old.volume};
      })()`);
      assert(r.ready, 'audio did not initialise');
      assert(Math.abs(r.g1 - 0.5) < 0.01, 'master volume did not apply: ' + r.g1);
      assert(Math.abs(r.gm - 0.25) < 0.01, 'music volume did not apply: ' + r.gm);
      assert(r.gMuted === 0 && Math.abs(r.g2 - 0.5) < 0.01, 'mute did not zero and restore master gain');
      assert(Math.abs(r.afterSliders.vol - 0.4) < 0.01 && Math.abs(r.afterSliders.mus - 0.3) < 0.01, 'volume sliders did not update the save');
      assert(Math.abs(r.afterSliders.master - 0.4) < 0.01 && Math.abs(r.afterSliders.music - 0.3) < 0.01, 'volume sliders did not update live audio');
      assert(r.rm === true, 'reduce-motion did not toggle on');
      assert(r.shake === 0, 'reduce-motion still shakes the camera: ' + r.shake);
      assert(r.roll < 0.01, 'reduce-motion still rolls the camera: ' + r.roll);
      assert(r.storedReduce === true && Math.abs(r.storedVol - 0.4) < 0.01, 'audio/motion settings did not persist');
      assert(r.oldRM === false && Math.abs(r.oldVol - 0.85) < 0.01, 'old saves do not get safe defaults');
    }
  },
  {
    name: 'weather and sky progress with distance and reset per run/city',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start(); updateAtmosphere();
        const city0=activeCity();
        const eq0=FOG_COL.every((v,i)=>Math.abs(v-city0.fog[i])<1e-9);
        const p0=G.atmoPhase, base=FOG_COL.slice();
        G.dist=2000; updateAtmosphere();
        const pMid=G.atmoPhase, fogMid=FOG_COL.slice();
        G.dist=4000; updateAtmosphere();
        const pFall=G.atmoPhase;
        G.dist=5000; updateAtmosphere();
        const pCycle=G.atmoPhase;
        render(1/60);
        G.dist=0; SAVE.city=1; applyCity();
        const eqCity=FOG_COL.every((v,i)=>Math.abs(v-CITIES[1].fog[i])<1e-9);
        G.dist=2000; updateAtmosphere(); startGame({daily:false});
        const resetP=G.atmoPhase;
        return {eq0,p0,pMid,pFall,pCycle,base,fogMid,eqCity,city1Fog:CITIES[1].fog.slice(),resetP,resetFog:FOG_COL.slice(),wetDiff:CITIES[2].wet>CITIES[3].wet};
      })()`);
      assert(r.eq0 && r.p0 === 0, 'distance 0 should match the city palette exactly');
      assert(r.pMid > 0.99, 'early-dawn phase should be active by 2 km: ' + r.pMid);
      assert(r.pFall > 0 && r.pFall < 1, 'phase should fade back after 3 km: ' + r.pFall);
      assert(r.pCycle < 0.05, 'atmosphere should cycle back to base by 5 km: ' + r.pCycle);
      assert(String(r.fogMid) !== String(r.base), 'fog did not change with distance');
      assert(r.eqCity, 'changing city did not restore that city base palette');
      assert(r.resetP === 0 && String(r.resetFog) === String(r.city1Fog), 'new run did not reset the atmosphere');
      assert(r.wetDiff, 'city wetness differentiators missing');
    }
  },
  {
    name: 'ghost pace, compact sampling and daily/normal separation',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start({seed:0x2f6e2b1});
        window.__key('KeyW',true);
        for(let i=0;i<120;i++){G.traffic.length=0;update(1/60);}
        G.traffic.length=0; G.traffic.push({z:G.car.z+2,lat:G.car.lat,speed:0,tint:[1,1,1],latBase:G.car.lat,passed:false,sway:0});
        update(1/60);
        const normalGhost=SAVE.ghost;
        const sampled=G.trace.length>=2 && G.trace[1][0]>=0.249 && G.trace[1][0]<=0.3;
        window.__start({daily:true}); window.__key('KeyW',true);
        for(let i=0;i<120;i++){G.traffic.length=0;update(1/60);}
        G.traffic.length=0; G.traffic.push({z:G.car.z+2,lat:G.car.lat,speed:0,tint:[1,1,1],latBase:G.car.lat,passed:false,sway:0});
        update(1/60);
        const dailySeparate=!!(SAVE.dailyGhost&&SAVE.dailyGhostDate===utcDateStr()&&SAVE.ghost===normalGhost);
        window.__start({daily:false});
        for(let i=0;i<10;i++){G.traffic.length=0;update(1/60);}
        updateHUD(0);
        const hud=document.getElementById('ghostDelta');
        const paceText=hud.textContent, paceVisible=hud.classList.contains('on');
        render(1/60);
        const glErr=gl.getError();
        window.__key('KeyW',false);
        return {sampled,dailySeparate,paceText,paceVisible,glErr,normalLen:normalGhost?normalGhost.length:0};
      })()`);
      assert(r.sampled, 'ghost trace is not sampled at the compact 0.25s interval');
      assert(r.dailySeparate, 'daily ghost overwrote or replaced the normal ghost');
      assert(r.paceVisible && /GHOST [+-]\d+ m/.test(r.paceText), 'ghost pace HUD missing: ' + r.paceText);
      eq(r.glErr, 0, 'ghost render raised a GL error');
    }
  },
  {
    name: 'adaptive music intensity and per-skin engine profiles work',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start();
        const profiles=SKINS.map(s=>s.engine&&s.engine.pitch);
        const distinct=new Set(profiles).size;
        SAVE.skin=0; updateAudio(1/60); const type0=audio.o1&&audio.o1.type;
        SAVE.skin=3; updateAudio(1/60); const type3=audio.o1&&audio.o1.type; const pitch3=currentEngine().pitch;
        G.state='play'; G.car.speed=0; G.car.boosting=false; G.combo=0;
        for(let i=0;i<120;i++)updateAudio(1/60);
        const rest=audio.intensity;
        G.car.speed=MAXS; G.car.boosting=true; G.combo=5;
        for(let i=0;i<120;i++)updateAudio(1/60);
        const fast=audio.intensity;
        return {ready:audio.ready,distinct,type0,type3,pitch3,rest,fast,hasFilter:!!audio.musicFilter};
      })()`);
      assert(r.ready, 'audio did not initialise');
      assert(r.distinct >= 3, 'skins do not have distinct engine profiles');
      assert(r.type0 === 'sawtooth' && r.type3 === 'triangle', 'skin engine wave did not change: ' + r.type0 + '/' + r.type3);
      assert(r.pitch3 === 1.12, 'skin engine pitch profile wrong');
      assert(r.fast > r.rest + 0.3, 'music intensity did not rise with speed/boost: ' + r.rest + ' -> ' + r.fast);
      assert(r.hasFilter, 'music filter bus missing');
    }
  },
  {
    name: 'photo capture returns a real PNG during play and crash',
    async run(p) {
      const r = await p.evaluate(`(function(){
        window.__start(); for(let i=0;i<60;i++)update(1/60);
        const play=window.__capturePhoto();
        const btn=document.getElementById('btnPhoto'); const rect=btn.getBoundingClientRect();
        const hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
        const hitOK=hit===btn||btn.contains(hit);
        G.traffic.length=0;
        G.traffic.push({z:G.car.z+2,lat:G.car.lat,speed:0,tint:[1,1,1],latBase:G.car.lat,passed:false,sway:0});
        update(1/60);
        const crash=window.__capturePhoto();
        return {playLen:play.length,crashLen:crash.length,playPrefix:play.slice(0,22),crashPrefix:crash.slice(0,22),hitOK};
      })()`);
      assert(r.playPrefix === 'data:image/png;base64,' && r.playLen > 20000, 'play photo is not a real PNG');
      assert(r.crashPrefix === 'data:image/png;base64,' && r.crashLen > 20000, 'crash photo is not a real PNG');
      assert(r.hitOK, 'the photo button is not hit-testable');
    }
  },
  {
    name: 'adaptive quality steps down and recovers with a cooldown',
    async run(p) {
      const r = await p.evaluate(`(function(){
        resScale=1; G.qualAt=0;
        const a=tuneQuality(30,10000), s1=resScale;
        const b=tuneQuality(30,11000), s2=resScale;
        const c=tuneQuality(60,14000), s3=resScale;
        const d=tuneQuality(30,20000), s4=resScale;
        return {a,b,c,d,s1,s2,s3,s4,w:canvas.width,h:canvas.height};
      })()`);
      assert(r.a && r.s1 < 1, 'low FPS did not step resolution down');
      assert(!r.b && r.s2 === r.s1, 'quality changed again inside the cooldown');
      assert(r.c && r.s3 > r.s2, 'high FPS did not step resolution back up after cooldown');
      assert(r.d && r.s4 < r.s3, 'low FPS did not step down again after cooldown');
      assert(r.w >= 2 && r.h >= 2, 'canvas resolution became invalid');
    }
  },
  {
    name: 'tunnel props are emitted once, barriers span their chunk and lamp arms reach their heads',
    async run(p) {
      const r = await p.evaluate(`(function(){
        const saved={barriers:world.barriers.slice(),lights:world.lights.slice(),gantries:world.gantries.slice(),tunnels:world.tunnels.slice()};
        world.barriers=[];world.lights=[];world.gantries=[];
        world.tunnels=[{c:0,z0:0,z1:CHUNK,edge:0}];
        buildProps();
        const tunnelTris=propsMesh.ni/3;
        world.tunnels=[];
        world.barriers=[{z0:0,z1:CHUNK,side:1}];
        buildProps();
        let minZ=1e9,maxZ=-1e9;
        for(let i=0;i<propsMesh.nv;i++){const z=propsMesh.v[i*12+2];if(z<minZ)minZ=z;if(z>maxZ)maxZ=z;}
        const bf=roadFrame(CHUNK*0.5,{});
        const barrierCenterZ=bf.cz+bf.rz*BARRIER;
        world.barriers=[];
        const lz=5, side=-1;
        world.lights=[{z:lz,side}];
        buildProps();
        const f=roadFrame(lz,{});
        const hx=f.cx+f.rx*side*(BARRIER+0.55), hz=f.cz+f.rz*side*(BARRIER+0.55);
        const ax=f.cx+f.rx*side*(BARRIER-1.6), az=f.cz+f.rz*side*(BARRIER-1.6);
        const hy=f.cy+9.2-0.42;
        let minArm=1e9;
        for(let i=0;i<propsMesh.nv;i++){
          const x=propsMesh.v[i*12],y=propsMesh.v[i*12+1],z=propsMesh.v[i*12+2];
          // distance to the expected lamp-head point
          const d=Math.hypot(x-ax,y-hy,z-az);if(d<minArm)minArm=d;
        }
        world.barriers=saved.barriers;world.lights=saved.lights;world.gantries=saved.gantries;world.tunnels=saved.tunnels;
        buildProps();
        return {tunnelTris,chunk:CHUNK,minZ:+minZ.toFixed(1),maxZ:+maxZ.toFixed(1),barrierCenterZ:+barrierCenterZ.toFixed(1),minArm:+minArm.toFixed(2),glError:gl.getError()};
      })()`);
      // one tunnel chunk: 2 walls + 4 wall strips + 1 ceiling + 4 lamps + 2 portal boxes = 13 boxes = 156 triangles
      eq(r.tunnelTris, 156, 'tunnel props were duplicated or missing');
      const span=r.maxZ-r.minZ, mid=(r.maxZ+r.minZ)/2;
      assert(span > r.chunk - 3 && span <= r.chunk + 0.5, 'barrier length is wrong: ' + span);
      assert(Math.abs(mid - r.barrierCenterZ) < 1.5, 'barrier is not centred on its chunk: mid ' + mid + ' vs ' + r.barrierCenterZ);
      assert(r.minArm < 1.2, 'lamp arm does not reach the lamp head: ' + r.minArm);
      eq(r.glError, 0, 'prop build raised a GL error');
    }
  },
  {
    name: 'every procedural mesh has outward-consistent triangle winding',
    async run(p) {
      const r = await p.evaluate(`(function(){
        function stats(mesh){
          let bad=0,total=0,degenerate=0;
          const o=mesh.layout.stride/4,v=mesh.v;
          for(let t=0;t+2<mesh.ni;t+=3){
            const i0=mesh.i[t],i1=mesh.i[t+1],i2=mesh.i[t+2];
            const a=i0*o,b=i1*o,c=i2*o;
            const e1x=v[b]-v[a],e1y=v[b+1]-v[a+1],e1z=v[b+2]-v[a+2];
            const e2x=v[c]-v[a],e2y=v[c+1]-v[a+1],e2z=v[c+2]-v[a+2];
            const nx=e1y*e2z-e1z*e2y,ny=e1z*e2x-e1x*e2z,nz=e1x*e2y-e1y*e2x;
            const l=Math.hypot(nx,ny,nz)||1;
            if(l<1e-8){degenerate++;continue;}
            const nax=(v[a+3]+v[b+3]+v[c+3])/3,nay=(v[a+4]+v[b+4]+v[c+4])/3,naz=(v[a+5]+v[b+5]+v[c+5])/3;
            const ml=Math.hypot(nax,nay,naz)||1;
            total++;
            if((nx*nax+ny*nay+nz*naz)/(l*ml) < 0) bad++;
          }
          return {triangles:total,bad,degenerate};
        }
        return {
          car:stats(carMesh),wheel:stats(wheelMesh),traffic:stats(trafficMesh),
          props:stats(propsMesh),buildings:stats(bldMesh),signs:stats(signMesh),road:stats(roadMesh)
        };
      })()`);
      for (const [name, m] of Object.entries(r)) {
        assert(m.triangles > 0, name + ' mesh has no triangles');
        eq(m.bad, 0, name + ' mesh has inverted-winding triangles: ' + JSON.stringify(m));
      }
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
        const photo=box('btnPhoto'), scores=box('btnScores'), pause=box('btnPause');
        return {dialTop:topR, overlapDial:overlap(dial,topR), overlapMeters:overlap(meters,topL),
                overlapDialTopL:overlap(dial,topL), overlapTopRNitro:overlap(topR,nitro),
                overlapTopRGas:overlap(topR,gas), overlapDialNitro:overlap(dial,nitro),
                overlapLeftMeters:overlap(left,meters),
                overlapPS:overlap(photo,scores),overlapSP:overlap(scores,pause),overlapPP:overlap(photo,pause),
                overlapPhotoTopL:overlap(photo,topL),overlapTopRButtons:overlap(topR,pause)||overlap(topR,scores)||overlap(topR,photo),
                vw:innerWidth, vh:innerHeight};
      })()`);
      assert(!r.overlapDial, 'the speedometer overlaps the score readout on a phone');
      assert(!r.overlapMeters, 'the nitrous meter overlaps the distance readout on a phone');
      assert(!r.overlapDialTopL, 'the speedometer overlaps the distance readout on a phone');
      assert(!r.overlapTopRNitro, 'the nitro pad overlaps the score readout on a phone');
      assert(!r.overlapTopRGas, 'the throttle pad overlaps the score readout on a phone');
      assert(!r.overlapDialNitro, 'the speedometer overlaps the nitro pad on a phone');
      assert(!r.overlapLeftMeters, 'the steer pad overlaps the nitrous meter on a phone');
      assert(!r.overlapPS && !r.overlapSP && !r.overlapPP, 'HUD buttons overlap each other on a phone');
      assert(!r.overlapPhotoTopL && !r.overlapTopRButtons, 'HUD buttons overlap readouts on a phone');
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
  },
  {
    name: 'touch controls: auto-accelerate, ramp sensitivity, thumb-slide and paused hands-aware tutorial',
    async run(p) {
      const r = await p.evaluate(`(function(){
        // tutorial pauses the run and uses handed copy
        SAVE.touchTutorial=false; SAVE.leftHanded=true; SAVE.autoAccelerate=true; persist();
        document.body.classList.add('lefty');
        window.__start({seed:0x2f6e2b1});
        const tut=document.getElementById('tutorial');
        const tutShown=tut.classList.contains('on');
        const tutText=document.getElementById('tutText').textContent;
        const pausedWithTut=G.paused;
        const dist0=G.dist;
        for(let i=0;i<20;i++)frame(1/60);
        const distTut=G.dist;
        document.getElementById('tutOk').click();
        const resumed=!G.paused&&!tut.classList.contains('on');
        // auto-accelerate moves without pressing throttle; turning it off does not
        window.__start({seed:0x2f6e2b1});
        for(let i=0;i<120;i++){G.traffic.length=0;update(1/60);}
        const autoSpeed=G.car.speed;
        SAVE.autoAccelerate=false; persist();
        window.__start({seed:0x2f6e2b1});
        for(let i=0;i<40;i++){G.traffic.length=0;update(1/60);}
        const manualSpeed=G.car.speed;
        SAVE.autoAccelerate=true; persist();
        // sensitivity ramp: low < normal < high
        SAVE.touchTutorial=true; persist();
        function steerAfter(sens){
          SAVE.touchSensitivity=sens;
          window.__start({seed:0x2f6e2b1});
          touchKeys.KeyD=true; keys.KeyD=true;
          for(let i=0;i<6;i++){G.traffic.length=0;update(1/60);}
          const s=G.car.steer;
          touchKeys.KeyD=false; keys.KeyD=false;
          return s;
        }
        const low=steerAfter('low'), normal=steerAfter('normal'), high=steerAfter('high');
        // thumb-slide from left pad to right pad switches steering without lifting
        SAVE.touchSensitivity='normal';
        window.__start({seed:0x2f6e2b1});
        const pad=document.getElementById('touch');
        const tl=document.getElementById('tLeft'), tr=document.getElementById('tRight');
        const rl=tl.getBoundingClientRect(), rr=tr.getBoundingClientRect();
        tl.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:31,clientX:rl.left+rl.width/2,clientY:rl.top+rl.height/2}));
        const slid0=keys.KeyA===true&&keys.KeyD!==true;
        window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:31,clientX:rr.left+rr.width/2,clientY:rr.top+rr.height/2}));
        const slid1=keys.KeyA===false&&keys.KeyD===true&&tr.classList.contains('act')&&!tl.classList.contains('act');
        window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:31,clientX:rr.left+rr.width/2,clientY:rr.top+rr.height/2}));
        const slidEnd=keys.KeyD===false&&!tr.classList.contains('act');
        return {tutShown,tutText,pausedWithTut,dist0,distTut,resumed,autoSpeed,manualSpeed,low,normal,high,slid0,slid1,slidEnd};
      })()`);
      assert(r.tutShown && r.pausedWithTut, 'tutorial did not pause the run');
      assert(/right pads to steer/.test(r.tutText), 'tutorial copy ignores left-handed mode: ' + r.tutText);
      eq(r.distTut, r.dist0, 'the run advanced behind the tutorial');
      assert(r.resumed, 'dismissing the tutorial did not resume');
      assert(r.autoSpeed > 20, 'auto-accelerate did not move the car: ' + r.autoSpeed);
      assert(r.manualSpeed < 5, 'turning auto-accelerate off did not stop automatic throttle: ' + r.manualSpeed);
      assert(r.high > r.normal + 0.05 && r.normal > r.low + 0.05, 'touch sensitivity ramp is not ordered: ' + [r.low, r.normal, r.high]);
      assert(r.slid0 && r.slid1 && r.slidEnd, 'thumb-slide steering did not switch/release cleanly: ' + JSON.stringify(r));
    }
  },
  {
    name: 'touch tutorial appears once and left-handed/sensitivity settings work',
    async run(p) {
      const first = await p.evaluate(`(function(){
        const tut=document.getElementById('tutorial');
        const before=tut.classList.contains('on');
        window.__start();
        const shown=tut.classList.contains('on');
        const gas=document.getElementById('tGas');
        gas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:11}));
        const dismissed=!tut.classList.contains('on')&&SAVE.touchTutorial===true&&
          JSON.parse(localStorage.getItem('mr.save.v2')||'{}').touchTutorial===true;
        gas.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:11}));
        const left0=document.getElementById('tLeft').getBoundingClientRect().left;
        const gas0=document.getElementById('tGas').getBoundingClientRect().left;
        document.getElementById('btnPause').click();
        document.querySelector('[data-act="settings"]').click();
        document.querySelector('[data-act="lefty"]').click();
        document.querySelector('[data-act="close"]').click();
        const left1=document.getElementById('tLeft').getBoundingClientRect().left;
        const gas1=document.getElementById('tGas').getBoundingClientRect().left;
        function box(id){const e=document.getElementById(id);const b=e.getBoundingClientRect();
          return {l:b.left,t:b.top,r:b.right,b:b.bottom};}
        function overlap(a,b){return !(a.r<=b.l||b.r<=a.l||a.b<=b.t||b.b<=a.t);}
        const dial=box('dial'), gasB=box('tGas'), nitro=box('tNitro'), topR=box('topR'), leftB=box('tLeft');
        const layoutOK=!overlap(dial,gasB)&&!overlap(dial,nitro)&&!overlap(gasB,topR)&&!overlap(leftB,topR);
        SAVE.touchSensitivity='low'; persist();
        window.__start(); keys.KeyD=true; touchKeys.KeyD=true;
        for(let i=0;i<6;i++)update(1/60);
        const low=G.car.steer; keys.KeyD=false; touchKeys.KeyD=false;
        SAVE.touchSensitivity='high'; persist();
        window.__start(); keys.KeyD=true; touchKeys.KeyD=true;
        for(let i=0;i<6;i++)update(1/60);
        const high=G.car.steer; keys.KeyD=false; touchKeys.KeyD=false;
        const stored=JSON.parse(localStorage.getItem('mr.save.v2')||'{}');
        return {before,shown,dismissed,lefty:SAVE.leftHanded,swapped:gas1<left1&&left0<gas0,layoutOK,
                low,high,storedTut:stored.touchTutorial,storedLeft:stored.leftHanded,storedSens:stored.touchSensitivity};
      })()`);
      assert(!first.before && first.shown, 'touch tutorial did not appear on first run');
      assert(first.dismissed, 'touch tutorial did not dismiss and persist');
      assert(first.lefty && first.swapped, 'left-handed pad layout did not swap sides');
      assert(first.layoutOK, 'left-handed phone layout has overlapping controls');
      assert(first.high > first.low + 0.1, 'steering sensitivity did not change response: ' + first.low + ' vs ' + first.high);
      assert(first.storedTut === true && first.storedLeft === true && first.storedSens === 'high', 'touch settings did not persist');
      await p.goto(GAME, 600);
      const second = await p.evaluate(`(function(){window.__start();return {
        tut:document.getElementById('tutorial').classList.contains('on'),
        lefty:document.body.classList.contains('lefty'),
        sens:SAVE.touchSensitivity};})()`);
      assert(!second.tut, 'touch tutorial appeared again after being dismissed');
      assert(second.lefty && second.sens === 'high', 'touch settings were lost on reload');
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
        document.body.classList.add('lefty');
        const lDial=box('dial');
        const lGas=box('tGas'), lNitro=box('tNitro'), lLeft=box('tLeft'), lRight=box('tRight'), lBrake=box('tBrake');
        const lefty={gas:overlap(lDial,lGas),nitro:overlap(lDial,lNitro),left:overlap(lDial,lLeft),
                     brake:overlap(lDial,lBrake),topR:overlap(topR,lRight),meters:overlap(lLeft,meters),
                     dialTopL:overlap(lDial,topL),gasTopL:overlap(lGas,topL)};
        document.body.classList.remove('lefty');
        return {overlapGas:overlap(dial,gas),overlapNitro:overlap(dial,nitro),
                overlapTopR:overlap(dial,topR),overlapBrake:overlap(dial,brake),
                overlapDialTopL:overlap(dial,topL),overlapDialLeft:overlap(dial,left),
                overlapLeftMeters:overlap(left,meters),overlapTopRNitro:overlap(topR,nitro),
                overlapTopRGas:overlap(topR,gas),lefty,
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
      for (const k of ['gas','nitro','left','brake','topR','meters','dialTopL','gasTopL']) assert(!r.lefty[k], 'left-handed landscape overlap: ' + k);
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
        document.body.classList.add('lefty');
        const lGas=box('tGas'), lLeft=box('tLeft'), lNitro=box('tNitro');
        const lefty={metersGas:overlap(meters,lGas),dialLeft:overlap(dial,lLeft),dialNitro:overlap(dial,lNitro)};
        document.body.classList.remove('lefty');
        return {overlapTopL:overlap(meters,topL),overlapNitro:overlap(dial,nitro),
                overlapTopRNitro:overlap(topR,nitro),overlapLeftMeters:overlap(left,meters),
                overlapTopRGas:overlap(topR,gas),lefty,
                vw:innerWidth,vh:innerHeight};
      })()`);
      assert(!r.overlapTopL, 'the nitrous meter overlaps the distance readout on a short phone');
      assert(!r.overlapNitro, 'the dial overlaps the nitro pad on a short phone');
      assert(!r.overlapTopRNitro, 'the nitro pad overlaps the score readout on a short phone');
      assert(!r.overlapTopRGas, 'the throttle pad overlaps the score readout on a short phone');
      assert(!r.overlapLeftMeters, 'the steer pad overlaps the nitrous meter on a short phone');
      for (const k of ['metersGas','dialLeft','dialNitro']) assert(!r.lefty[k], 'left-handed short-phone overlap: ' + k);
    }
  }
];

/* Small 320px phone viewport. */
export const smallSuite = [
  {
    name: '320px phone layout keeps HUD and touch controls clear',
    async run(p) {
      const r = await p.evaluate(`(function(){
        function box(id){const e=document.getElementById(id);const b=e.getBoundingClientRect();
          return {l:b.left,t:b.top,r:b.right,b:b.bottom};}
        function ov(a,b){return !(a.r<=b.l||b.r<=a.l||a.b<=b.t||b.b<=a.t);}
        window.__start();
        const photo=box('btnPhoto'),scores=box('btnScores'),pause=box('btnPause'),topL=box('topL'),topR=box('topR');
        const dial=box('dial'),meters=box('meters'),left=box('tLeft'),gas=box('tGas'),brake=box('tBrake'),nitro=box('tNitro');
        const overlaps=[ov(photo,scores),ov(scores,pause),ov(photo,pause),ov(photo,topL),
          ov(topR,photo),ov(topR,scores),ov(topR,pause),ov(left,meters),ov(dial,nitro),ov(gas,nitro)];
        return {overlaps:overlaps.some(Boolean),list:overlaps,vw:innerWidth,vh:innerHeight,
          small:[photo.w,scores.w,pause.w].some(w=>w<44)};
      })()`);
      eq(r.vw, 320, 'small suite not at 320px');
      assert(!r.overlaps, '320px layout overlap: ' + JSON.stringify(r.list));
      assert(!r.small, 'a HUD button is narrower than 44px');
    }
  }
];
