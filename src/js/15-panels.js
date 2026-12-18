/* ============================================================
   PANELS · SETTINGS · SCORES · GLOBAL LEADERBOARD
   ============================================================ */
let PANEL=null;
let _resetArmed=false, _importOpen=false, _panelReturnFocus=null, _panelFocusFresh=false;
let LB={endpoint:'',entries:[],updated:0,ready:false};
function fmtSpeed(mps){return SAVE.units==='mph'?Math.round(mps*2.23693629):Math.round(mps*3.6);}
function fmtUpdated(ms){const d=new Date(Number(ms));if(isNaN(d.getTime()))return 'no updates yet';return d.toISOString().slice(0,16).replace('T',' ')+' UTC';}
function unitLabel(){return SAVE.units==='mph'?'MPH':'KM/H';}
function toast(msg,ms){
  const t=document.getElementById('toast');
  t.textContent=msg; t.style.opacity='1';
  clearTimeout(t._h); t._h=setTimeout(()=>{t.style.opacity='0';},ms||2200);
}
function capturePhotoData(){
  if(!GL_OK||ctxLost)return '';
  render(1/60);
  return canvas.toDataURL('image/png');
}
function savePhotoAnchor(blob,filename){
  try{
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;a.download=filename;
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
    return true;
  }catch(e){return false;}
}
function savePhotoBlob(blob,filename){
  try{
    if(navigator.canShare&&navigator.share&&typeof File!=='undefined'){
      const file=new File([blob],filename,{type:'image/png'});
      if(navigator.canShare({files:[file]})){
        return navigator.share({files:[file],title:'MIDNIGHT RUN'})
          .then(()=>true).catch(()=>savePhotoAnchor(blob,filename));
      }
    }
  }catch(e){}
  return Promise.resolve(savePhotoAnchor(blob,filename));
}
function capturePhoto(){
  if(!GL_OK||ctxLost){toast('photo unavailable');return false;}
  const stamp=new Date().toISOString().replace(/[:.]/g,'-').slice(0,19);
  const filename='midnight-run-'+stamp+'.png';
  try{render(1/60);}catch(e){toast('photo failed');return false;}
  if(canvas.toBlob&&typeof Blob!=='undefined'){
    try{
      canvas.toBlob(blob=>{
        if(!blob){toast('photo failed');return;}
        savePhotoBlob(blob,filename).then(ok=>toast(ok?'photo saved':'photo failed'));
      },'image/png');
      return true;
    }catch(e){}
  }
  let url='';
  try{url=capturePhotoData();}catch(e){}
  if(!url||url.length<1000){toast('photo failed');return false;}
  try{
    const a=document.createElement('a');
    a.href=url;a.download=filename;
    document.body.appendChild(a);a.click();a.remove();
    toast('photo saved');
    return true;
  }catch(e){toast('photo failed');return false;}
}
function syncBodyClass(){
  const tut=document.getElementById('tutorial');
  const tutOn=!!(tut&&tut.classList.contains('on'));
  // keep the touch pads visible under the paused first-run tutorial so the player sees them
  document.body.classList.toggle('playing',G.state==='play'&&(!G.paused||tutOn)&&!PANEL);
}
function setPaused(v){
  G.paused=!!v;
  if(v){clearInputs();pauseDirty=true;}
  if(v)audioSuspend(); else audioResume();
  syncBodyClass();
}
let _nameTimer=null;
function setPanel(kind){
  const p=document.getElementById('panel');
  const wasOpen=!!PANEL;
  if(kind&&!wasOpen)_panelReturnFocus=document.activeElement;
  PANEL=kind;
  if(kind)clearInputs();
  if(kind!=='settings'){_resetArmed=false;_importOpen=false;}
  if(!kind){
    p.classList.remove('on');syncBodyClass();
    if(_panelReturnFocus&&_panelReturnFocus.isConnected&&_panelReturnFocus.focus){
      try{_panelReturnFocus.focus({preventScroll:true});}catch(e){}
    }
    return;
  }
  p.classList.add('on');
  _panelFocusFresh=true;
  renderPanel(kind);
  syncBodyClass();
}
function esc(v){
  return String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function sanitiseEntries(list){
  if(!Array.isArray(list))return [];
  const out=[];
  for(const e of list){
    if(!e||typeof e!=='object')continue;
    const score=Number(e.score);
    if(!isFinite(score))continue;
    out.push({name:String(e.name==null?'':e.name).slice(0,12),
              score:Math.max(0,Math.round(score)),
              dist:Number.isFinite(Number(e.dist))?Math.max(0,Math.round(Number(e.dist))):0,
              city:String(e.city||'').slice(0,16),
              skin:String(e.skin||'').slice(0,16),
              daily:(typeof e.daily==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(e.daily))?e.daily:'',
              ts:Number.isFinite(Number(e.ts))?Number(e.ts):0});
  }
  out.sort((a,b)=>b.score-a.score);
  return out.slice(0,100);
}
function swatch(cells){
  return '<span class="swatch">'+cells.map(c=>'<i style="background:rgb('+c.map(v=>Math.round(v*255)).join(',')+')"></i>').join('')+'</span>';
}
function missionRowsHTML(){
  let h='<div class="sub" style="margin:16px 0 2px">MISSIONS</div>';
  for(const m of MISSIONS){
    const tier=missionTier(m.id),p=missionProgress(m,tier);
    h+='<div class="row"><span>'+esc(m.name)+' T'+(tier+1)+'<small>'+esc(m.desc)+'</small></span><span>'+
       (p>=1?'READY':Math.round(p*100)+'%')+'</span></div>';
  }
  return h;
}
function pauseHTML(){
  return '<h3>PAUSED</h3><div class="sub">'+activeCity().name+' &middot; '+activeSkin().name+'</div>'+
   '<div class="row"><span>Speed<small>this run</small></span><span>'+fmtSpeed(G.car.speed)+' '+unitLabel()+'</span></div>'+
   '<div class="row"><span>Distance<small>'+Math.floor(G.dist)+' m this run</small></span><span>'+Math.floor(G.dist)+' m</span></div>'+
   '<div class="row"><span>Score<small>personal best '+SAVE.best.score+'</small></span><span>'+G.score+'</span></div>'+
   '<div class="row"><span>Career<small>'+SAVE.totals.runs+' runs</small></span><span>'+SAVE.totals.dist+' m</span></div>'+
   '<div class="row"><span>Best chain<small>highest near-miss chain</small></span><span>x'+(SAVE.best.combo||0)+'</span></div>'+
   missionRowsHTML()+
   '<div class="btns">'+
     '<button type="button" class="btn2 pri" data-act="resume">Resume</button>'+
     '<button type="button" class="btn2" data-act="garage">Garage</button>'+
     '<button type="button" class="btn2" data-act="settings">Settings</button>'+
     '<button type="button" class="btn2" data-act="scores">Scores</button>'+
     '<button type="button" class="btn2" data-act="restart">Restart</button>'+
     '<button type="button" class="btn2" data-act="menu">Menu</button>'+
   '</div>';
}
function settingsHTML(){
  let skinTiles='';
  for(let i=0;i<SKINS.length;i++){
    const sk=SKINS[i],ok=unlockedSkin(i);
    skinTiles+='<button type="button" class="tile'+(SAVE.skin===i?' sel':'')+(ok?'':' lock')+'" data-act="skin" data-val="'+i+'">'+
      sk.name+swatch([sk.body,sk.glass,sk.tail,sk.accent])+
      (ok?'':'<span class="lockmsg">LOCKED &middot; '+sk.unlock+' m</span>')+'</button>';
  }
  let cityTiles='';
  for(let i=0;i<CITIES.length;i++){
    const ct=CITIES[i],ok=unlockedCity(i);
    cityTiles+='<button type="button" class="tile'+(SAVE.city===i?' sel':'')+(ok?'':' lock')+'" data-act="city" data-val="'+i+'">'+
      ct.name+swatch(ct.neon.slice(0,4))+
      (ok?'':'<span class="lockmsg">LOCKED &middot; '+ct.unlock+' m</span>')+'</button>';
  }
  return '<h3>SETTINGS</h3><div class="sub">car, city and profile</div>'+
   '<div class="row"><span>Speed units<small>speedometer and readouts</small></span>'+
     '<button class="opt'+(SAVE.units==='mph'?' sel':'')+'" data-act="units">'+unitLabel()+'</button></div>'+
   '<div class="row"><span>Callsign<small>shown on the leaderboard</small></span>'+
     '<input class="txt" id="optName" aria-label="Callsign" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" maxlength="12" value="'+esc(SAVE.name||'')+'" placeholder="RANDOM"></div>'+
   '<div class="row"><span>Touch steering<small>steering response</small></span>'+
     '<button class="opt" data-act="sensitivity">'+({low:'LOW',normal:'NORMAL',high:'HIGH'}[SAVE.touchSensitivity]||'NORMAL')+'</button></div>'+
   '<div class="row"><span>Left-handed pads<small>swap steer and throttle sides</small></span>'+
     '<button class="opt'+(SAVE.leftHanded?' sel':'')+'" data-act="lefty">'+(SAVE.leftHanded?'ON':'OFF')+'</button></div>'+
   '<div class="row"><span>Auto-accelerate<small>touch: throttle without holding gas</small></span>'+
     '<button class="opt'+(SAVE.autoAccelerate?' sel':'')+'" data-act="autoaccel">'+(SAVE.autoAccelerate?'ON':'OFF')+'</button></div>'+
   '<div class="row"><span>Profile backup<small>export or import save JSON</small></span>'+
     '<span style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">'+
     '<button class="opt" data-act="export">EXPORT</button>'+
     '<button class="opt" data-act="import">IMPORT</button></span></div>'+
   '<div id="importBox" class="'+(_importOpen?'on':'')+'">'+
     '<textarea id="importText" placeholder="Paste a MIDNIGHT RUN save JSON here"></textarea>'+
     '<div class="btns" style="margin-top:10px">'+
       '<button type="button" class="btn2 pri" data-act="import-apply">Apply import</button>'+
       '<button type="button" class="btn2" data-act="import-cancel">Cancel</button>'+
     '</div></div>'+
   '<div class="row"><span>Audio<small>engine, tyres and score</small></span>'+
     '<button class="opt'+(SAVE.muted?'':' sel')+'" data-act="audio">'+(SAVE.muted?'OFF':'ON')+'</button></div>'+
   '<div class="row"><span>Master volume<small>all sound</small></span>'+
     '<input class="range" type="range" id="optVolume" aria-label="Master volume" min="0" max="100" step="1" value="'+Math.round(SAVE.volume*100)+'"></div>'+
   '<div class="row"><span>Music volume<small>synthwave and ambience</small></span>'+
     '<input class="range" type="range" id="optMusic" aria-label="Music volume" min="0" max="100" step="1" value="'+Math.round(SAVE.musicVolume*100)+'"></div>'+
   '<div class="row"><span>Reduce motion<small>less shake, blur and FOV kick</small></span>'+
     '<button class="opt'+(SAVE.reduceMotion?' sel':'')+'" data-act="motion">'+(SAVE.reduceMotion?'ON':'OFF')+'</button></div>'+
   '<div class="row"><span>Bloom<small>post-processing glow</small></span>'+
     '<button class="opt'+(SAVE.bloom?' sel':'')+'" data-act="bloom">'+(SAVE.bloom?'ON':'OFF')+'</button></div>'+
   '<div class="row"><span>Ghost replay<small>your personal best as a translucent car</small></span>'+
     '<button class="opt'+(SAVE.showGhost?' sel':'')+'" data-act="ghost">'+(SAVE.showGhost?'ON':'OFF')+'</button></div>'+
   '<div class="btns">'+
     '<button type="button" class="btn2 pri" data-act="close">Done</button>'+
     '<button type="button" class="btn2" data-act="reset">'+(_resetArmed?'CONFIRM RESET':'Reset save')+'</button>'+
   '</div>';
}
function garageHTML(){
  let skins='',cities='';
  for(let i=0;i<SKINS.length;i++){
    const sk=SKINS[i],ok=unlockedSkin(i);
    skins+='<button type="button" class="tile'+(SAVE.skin===i?' sel':'')+(ok?'':' lock')+'" data-act="skin" data-val="'+i+'">'+
      sk.name+swatch([sk.body,sk.glass,sk.tail,sk.accent])+
      (ok?'':'<span class="lockmsg">LOCKED &middot; '+sk.unlock+' m</span>')+'</button>';
  }
  for(let i=0;i<CITIES.length;i++){
    const ct=CITIES[i],ok=unlockedCity(i);
    cities+='<button type="button" class="tile'+(SAVE.city===i?' sel':'')+(ok?'':' lock')+'" data-act="city" data-val="'+i+'">'+
      ct.name+swatch(ct.neon.slice(0,4))+
      (ok?'':'<span class="lockmsg">LOCKED &middot; '+ct.unlock+' m</span>')+'</button>';
  }
  let next=null;
  for(const sk of SKINS)if(SAVE.totals.dist<sk.unlock&&(!next||sk.unlock<next.at))next={name:sk.name,at:sk.unlock};
  for(const ct of CITIES)if(SAVE.totals.dist<ct.unlock&&(!next||ct.unlock<next.at))next={name:ct.name,at:ct.unlock};
  const prog=next?Math.min(100,Math.round(SAVE.totals.dist/next.at*100)):100;
  const career='<div class="row"><span>Career distance<small>unlocks skins and cities</small></span><span>'+SAVE.totals.dist.toLocaleString()+' m</span></div>'+
    '<div class="row"><span>'+(next?('Next: '+esc(next.name)):'All unlocked')+'<small>'+(next?(SAVE.totals.dist+' / '+next.at+' m ('+prog+'%)'):'everything in the garage is yours')+'</small></span>'+
    '<span>'+(next?prog+'%':'100%')+'</span></div>';
  return '<h3>GARAGE</h3><div class="sub">cars, cities and career progress</div>'+career+
    '<div class="sub" style="margin:22px 0 2px">CAR SKIN</div><div class="grid2">'+skins+'</div>'+
    '<div class="sub" style="margin:22px 0 2px">CITY</div><div class="grid2">'+cities+'</div>'+
    '<div class="btns"><button type="button" class="btn2 pri" data-act="close">Done</button></div>';
}
function cityDisplayName(id){const c=CITIES.find(c=>c.id===id);return c?c.name:'';}
function skinDisplayName(id){const s=SKINS.find(s=>s.id===id);return s?s.name:'';}
function entryBadges(r){
  const city=cityDisplayName(String(r.city||''));
  const skin=skinDisplayName(String(r.skin||''));
  if(!city&&!skin)return '';
  return '<div class="badges">'+(city?'<span class="badge">'+esc(city)+'</span>':'')+
    (skin?'<span class="badge">'+esc(skin)+'</span>':'')+'</div>';
}
function scoreRows(list,meName,emptyMsg){
  if(!list.length)return '<tr><td colspan="3" style="color:rgba(190,215,255,.4);text-align:center;padding:22px">'+
    esc(emptyMsg||'no runs recorded yet')+'</td></tr>';
  return list.slice(0,10).map((r,i)=>{
    const me=(meName&&r.name===meName)?' me':'';
    return '<tr class="'+me+'"><td>'+(i+1)+'</td><td><div>'+esc(r.name||'ANON')+'</div>'+entryBadges(r)+'</td><td>'+esc(r.score)+'</td></tr>';
  }).join('');
}
let SCORES_TAB='global', SCORE_CITY='', SCORE_SKIN='';
function scoresHTML(){
  const me=SAVE.name||'';
  const showGlobal=SCORES_TAB==='global', showDaily=SCORES_TAB==='daily';
  const today=utcDateStr();
  let list=(showDaily?(LB.entries||[]).filter(e=>e.daily===today):(showGlobal?(LB.entries||[]):(SAVE.scores||[]))).slice();
  if(SCORE_CITY)list=list.filter(e=>e.city===SCORE_CITY);
  if(SCORE_SKIN)list=list.filter(e=>e.skin===SCORE_SKIN);
  list.sort((a,b)=>b.score-a.score);
  const myRank=me?list.findIndex(e=>e.name===me):-1;
  const filtered=!!(SCORE_CITY||SCORE_SKIN);
  const yourRank=(myRank>=10)?('<div class="yourrank"><span>YOUR RANK</span><span>'+esc(me)+'</span><b>#'+(myRank+1)+'</b><span>'+esc(list[myRank].score)+'</span></div>'):'';
  let cityOpts='<option value="">CITY: ALL</option>';
  for(const c of CITIES)cityOpts+='<option value="'+esc(c.id)+'"'+(SCORE_CITY===c.id?' selected':'')+'>'+esc(c.name)+'</option>';
  let skinOpts='<option value="">SKIN: ALL</option>';
  for(const sk of SKINS)skinOpts+='<option value="'+esc(sk.id)+'"'+(SCORE_SKIN===sk.id?' selected':'')+'>'+esc(sk.name)+'</option>';
  return '<h3>LEADERBOARD</h3><div class="sub">'+
    (LB.ready?(LB.updated?('global board · '+fmtUpdated(LB.updated)):'global board · no updates yet'):'global board · not reachable')+
    '</div>'+
   '<div class="tabs" role="tablist" aria-label="Leaderboard board"><button type="button" role="tab" aria-selected="'+showGlobal+'" class="opt'+(showGlobal?' sel':'')+'" data-act="tab-global">Global</button>'+
   '<button type="button" role="tab" aria-selected="'+showDaily+'" class="opt'+(showDaily?' sel':'')+'" data-act="tab-daily">Daily</button>'+
   '<button type="button" role="tab" aria-selected="'+(SCORES_TAB==='local')+'" class="opt'+((SCORES_TAB==='local')?' sel':'')+'" data-act="tab-local">Yours</button></div>'+
   '<div class="filters"><select data-filter="city" aria-label="Filter by city">'+cityOpts+'</select>'+
   '<select data-filter="skin" aria-label="Filter by skin">'+skinOpts+'</select></div>'+
   ((SAVE.pendingSubs&&SAVE.pendingSubs.length)?('<div class="sub" style="color:rgba(255,180,120,.8)">'+
      SAVE.pendingSubs.length+' submission'+(SAVE.pendingSubs.length>1?'s':'')+' queued — will retry</div>'):'')+
   '<table class="tbl"><tbody>'+scoreRows(list,me,filtered?'no entries match this filter':(showDaily?'no daily runs yet':'no runs recorded yet'))+'</tbody></table>'+
   yourRank+
   '<div class="btns">'+
     '<button type="button" class="btn2 pri" data-act="close">Close</button>'+
     '<button type="button" class="btn2" data-act="submit">Submit best</button>'+
     '<button type="button" class="btn2" data-act="refresh">Refresh</button>'+
   '</div>';
}
function renderPanel(kind){
  if(_nameTimer){clearTimeout(_nameTimer);_nameTimer=null;}
  const card=document.getElementById('panelCard');
  const activeBefore=document.activeElement;
  let restoreSel=null;
  if(activeBefore&&card.contains(activeBefore)){
    if(activeBefore.id)restoreSel='#'+activeBefore.id;
    else if(activeBefore.dataset&&activeBefore.dataset.act){
      restoreSel='[data-act="'+activeBefore.dataset.act+'"]'+
        (activeBefore.dataset.val!==undefined?'[data-val="'+activeBefore.dataset.val+'"]':'');
    }
  }
  card.innerHTML = kind==='pause'?pauseHTML():(kind==='settings'?settingsHTML():(kind==='garage'?garageHTML():scoresHTML()));
  const panel=document.getElementById('panel');
  const heading=card.querySelector('h3');
  if(panel&&heading)panel.setAttribute('aria-label',heading.textContent);
  let focusTarget=restoreSel?card.querySelector(restoreSel):null;
  if(!focusTarget&&_panelFocusFresh)focusTarget=card.querySelector('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])');
  _panelFocusFresh=false;
  if(focusTarget&&focusTarget.focus){try{focusTarget.focus({preventScroll:true});}catch(e){}}
  const nm=document.getElementById('optName');
  if(nm){
    const applyName=(fallback)=>{
      let clean=cleanCallsign(nm.value);
      if(!clean){
        if(!fallback)return false;
        clean=SAVE.name||randomCallsign();
        nm.value=clean;
        toast('callsign cannot be empty');
      }else if(nm.value!==clean)nm.value=clean;
      SAVE.name=clean;
      const okSave=persist();
      if(!okSave)toast('storage unavailable - callsign not saved');
      return okSave;
    };
    nm.addEventListener('change',()=>{ if(_nameTimer){clearTimeout(_nameTimer);_nameTimer=null;} if(applyName(true)) toast('callsign saved'); });
    nm.addEventListener('input',()=>{ if(_nameTimer)clearTimeout(_nameTimer); _nameTimer=setTimeout(()=>{_nameTimer=null;applyName(false);},400); });
    nm.addEventListener('blur',()=>{ if(_nameTimer){clearTimeout(_nameTimer);_nameTimer=null;} applyName(true); });
  }
  const vol=document.getElementById('optVolume');
  if(vol){
    vol.addEventListener('input',()=>{SAVE.volume=clamp(Number(vol.value)/100,0,1);applyAudioSettings();});
    vol.addEventListener('change',()=>persist());
  }
  const mus=document.getElementById('optMusic');
  if(mus){
    mus.addEventListener('input',()=>{SAVE.musicVolume=clamp(Number(mus.value)/100,0,1);applyAudioSettings();});
    mus.addEventListener('change',()=>persist());
  }
}
document.getElementById('panelCard').addEventListener('keydown',e=>{
  if(e.key!=='Tab')return;
  const f=[...e.currentTarget.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')]
    .filter(el=>el.offsetParent!==null);
  if(!f.length)return;
  const first=f[0],last=f[f.length-1];
  if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
  else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
});
document.getElementById('panelCard').addEventListener('change',e=>{
  const sel=e.target.closest('[data-filter]'); if(!sel)return;
  if(sel.dataset.filter==='city')SCORE_CITY=sel.value;
  if(sel.dataset.filter==='skin')SCORE_SKIN=sel.value;
  renderPanel('scores');
});
document.getElementById('panelCard').addEventListener('click',e=>{
  const t=e.target.closest('[data-act]'); if(!t)return;
  const act=t.dataset.act, val=t.dataset.val;
  if(act!=='reset'&&_resetArmed)_resetArmed=false;
  if(act==='close'){setPanel(null);setPaused(false);return;}
  if(act==='resume'){setPanel(null);setPaused(false);return;}
  if(act==='settings'){renderPanel('settings');PANEL='settings';return;}
  if(act==='garage'){renderPanel('garage');PANEL='garage';return;}
  if(act==='scores'){SCORES_TAB='global';renderPanel('scores');PANEL='scores';refreshLeaderboard().then(()=>{if(PANEL==='scores')renderPanel('scores');});return;}
  if(act==='tab-global'){SCORES_TAB='global';renderPanel('scores');return;}
  if(act==='tab-daily'){SCORES_TAB='daily';renderPanel('scores');return;}
  if(act==='tab-local'){SCORES_TAB='local';renderPanel('scores');return;}
  if(act==='restart'){setPanel(null);setPaused(false);startGame({daily:!!G.dailyMode});return;}
  if(act==='menu'){setPanel(null);setPaused(false);toMenu();return;}
  if(act==='units'){SAVE.units=SAVE.units==='kmh'?'mph':'kmh';persist();renderPanel('settings');updateHUD(0);return;}
  if(act==='audio'){SAVE.muted=!SAVE.muted;persist();applyAudioSettings();renderPanel('settings');return;}
  if(act==='bloom'){SAVE.bloom=!SAVE.bloom;persist();renderPanel('settings');return;}
  if(act==='motion'){SAVE.reduceMotion=!SAVE.reduceMotion;persist();renderPanel('settings');return;}
  if(act==='sensitivity'){const order=['low','normal','high'];SAVE.touchSensitivity=order[(order.indexOf(SAVE.touchSensitivity)+1)%order.length];persist();renderPanel('settings');return;}
  if(act==='lefty'){SAVE.leftHanded=!SAVE.leftHanded;document.body.classList.toggle('lefty',SAVE.leftHanded);persist();renderPanel('settings');return;}
  if(act==='autoaccel'){SAVE.autoAccelerate=!SAVE.autoAccelerate;persist();renderPanel('settings');return;}
  if(act==='ghost'){SAVE.showGhost=!SAVE.showGhost;persist();if(!SAVE.showGhost)G.ghostValid=false;renderPanel('settings');return;}
  if(act==='skin'){const i=+val;if(!unlockedSkin(i)){toast('locked · drive '+SKINS[i].unlock+' m');return;}
    SAVE.skin=i;rebuildCarMesh();persist();renderPanel('settings');toast('skin: '+SKINS[i].name);return;}
  if(act==='city'){const i=+val;if(!unlockedCity(i)){toast('locked · drive '+CITIES[i].unlock+' m');return;}
    SAVE.city=i;applyCity();persist();renderPanel('settings');toast('city: '+CITIES[i].name);return;}
  if(act==='reset'){
    if(!_resetArmed){_resetArmed=true;renderPanel('settings');toast('press reset again to erase everything');return;}
    _resetArmed=false;
    SAVE=freshSave();persist();document.body.classList.toggle('lefty',!!SAVE.leftHanded);applyCity();rebuildCarMesh();
    applyAudioSettings();
    try{localStorage.removeItem('mr_best');localStorage.removeItem('mr_score');}catch(e){}
    lastHud.b=-1; lastHud.ul=null; updateHUD(0);
    const best=document.getElementById('best');
    if(best)best.textContent='PERSONAL BEST — 0 M · 0 PTS';
    renderPanel('settings');toast('save reset');
    return;
  }
  if(act==='submit'){submitBest().then(ok=>{if(PANEL==='scores')renderPanel('scores');});return;}
  if(act==='refresh'){refreshLeaderboard().then(ok=>{if(PANEL==='scores')renderPanel('scores');toast(ok?'refreshed':'could not refresh - offline');});return;}
  if(act==='export'){
    const txt=exportSave();
    const fallback=()=>{_importOpen=true;renderPanel('settings');const ta=document.getElementById('importText');if(ta){ta.value=txt;ta.select();}toast('copy your save from the box');};
    try{
      if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(txt).then(()=>toast('save copied to clipboard')).catch(fallback);}
      else fallback();
    }catch(e){fallback();}
    return;
  }
  if(act==='import'){_importOpen=true;renderPanel('settings');const ta=document.getElementById('importText');if(ta)ta.focus();return;}
  if(act==='import-cancel'){_importOpen=false;renderPanel('settings');return;}
  if(act==='import-apply'){
    const ta=document.getElementById('importText');
    const ok=importSave(ta?ta.value:'');
    _importOpen=false;renderPanel('settings');
    toast(ok?'save imported':'invalid save data');
    return;
  }
});
function fetchWithTimeout(url,opts,ms){
  const ctrl=(typeof AbortController!=='undefined')?new AbortController():null;
  const timer=ctrl?setTimeout(()=>ctrl.abort(),ms||10000):null;
  const o=Object.assign({},opts||{});
  if(ctrl)o.signal=ctrl.signal;
  return fetch(url,o).finally(()=>{if(timer)clearTimeout(timer);});
}
function refreshLeaderboard(){
  // no network on a file:// document: there is no global board to talk to
  if(location.protocol==='file:'){ LB.ready=false; return Promise.resolve(false); }
  return fetchWithTimeout('leaderboard.json',{cache:'no-store'},10000).then(r=>r.ok?r.json():null).then(j=>{
    if(j&&typeof j==='object'){
      LB.endpoint=String(j.endpoint||'').replace(/\/+$/,'');
      LB.entries=sanitiseEntries(j.entries);
      LB.updated=Number(j.updated)||0;
      LB.ready=true;
    }else{ LB.ready=false; }
    return LB.ready;
  }).catch(()=>{LB.ready=false;return false;});
}
function submitBases(){
  const bases=[];
  const ep=String(LB.endpoint||'').replace(/\/+$/,'');
  // same-origin first when the page is served over HTTP(S): serve.py exposes the API there
  if(location.protocol==='http:'||location.protocol==='https:')bases.push('');
  if(/^https?:\/\//.test(ep)&&ep!==location.origin)bases.push(ep);
  return bases;
}
function bestRun(){
  if(!SAVE.scores.length)return null;
  return SAVE.scores.slice().sort((a,b)=>b.score-a.score)[0];
}
function dailyBestRun(){
  const today=utcDateStr();
  const list=(SAVE.scores||[]).filter(r=>r.daily===today).sort((a,b)=>b.score-a.score);
  return list[0]||null;
}
let _submitting=false, _flushing=false;
function makeSubmissionId(){
  try{if(typeof crypto!=='undefined'&&crypto.randomUUID)return crypto.randomUUID();}catch(e){}
  return 'sub-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10);
}
function postSubmission(item){
  const bases=submitBases();
  if(!bases.length)return Promise.resolve({kind:'transient',json:null});
  const payload={name:item.name,score:item.score,dist:item.dist,city:item.city||'',skin:item.skin||'',
                 submission_id:item.submission_id};
  if(item.daily)payload.daily=item.daily;
  const body=JSON.stringify(payload);
  const tryBase=(i)=>{
    if(i>=bases.length)return Promise.resolve({kind:'transient',json:null});
    return fetchWithTimeout((bases[i]||'')+'/api/leaderboard',
        {method:'POST',headers:{'Content-Type':'application/json'},body},10000)
      .then(r=>{
        if(r&&r.ok){
          return r.json().then(j=>{
            if(j&&j.ok&&Array.isArray(j.entries)){
              LB.entries=sanitiseEntries(j.entries);LB.updated=Number(j.updated)||Date.now();LB.ready=true;
              return {kind:'ok',json:j};
            }
            return tryBase(i+1);
          }).catch(()=>tryBase(i+1));
        }
        const status=r&&r.status;
        if(status>=400&&status<500&&status!==429&&status!==408)return {kind:'permanent',status,json:null};
        return tryBase(i+1);
      }).catch(()=>tryBase(i+1));
  };
  return tryBase(0);
}
function queueSubmission(item){
  if(!Array.isArray(SAVE.pendingSubs))SAVE.pendingSubs=[];
  if(SAVE.pendingSubs.some(p=>p.submission_id===item.submission_id))return false;
  SAVE.pendingSubs.push(item);
  if(SAVE.pendingSubs.length>3)SAVE.pendingSubs=SAVE.pendingSubs.slice(-3);
  persist();
  return true;
}
function submitBest(){
  const dailyTab=SCORES_TAB==='daily';
  const rec=dailyTab?dailyBestRun():bestRun();
  if(!rec){toast(dailyTab?'no daily run to submit':'no runs to submit');return Promise.resolve(false);}
  if(_submitting)return Promise.resolve(false);
  if(!submitBases().length){toast('no global board - saved locally');return Promise.resolve(false);}
  _submitting=true;
  if(!rec.submission_id){rec.submission_id=makeSubmissionId();persist();}
  const item={name:(SAVE.name||'ANON').slice(0,12),score:rec.score,dist:rec.dist,
              city:rec.city||'',skin:rec.skin||'',daily:rec.daily||'',
              submission_id:rec.submission_id,ts:Date.now()};
  const enqueue=()=>{const added=queueSubmission(item);toast(added?'offline - queued for retry':'offline - already queued');return false;};
  return postSubmission(item).then(res=>{
    if(res.kind==='ok'){
      SAVE.pendingSubs=(SAVE.pendingSubs||[]).filter(p=>p.submission_id!==item.submission_id);persist();
      toast('score submitted');return true;
    }
    if(res.kind==='permanent'){toast('score was rejected by the board');return false;}
    return enqueue();
  }).catch(enqueue).finally(()=>{_submitting=false;});
}
function flushPendingSubs(){
  if(_flushing)return Promise.resolve(false);
  if(!Array.isArray(SAVE.pendingSubs)||!SAVE.pendingSubs.length)return Promise.resolve(true);
  if(!submitBases().length)return Promise.resolve(false);
  _flushing=true;
  const queue=SAVE.pendingSubs.slice();
  let idx=0;
  const next=()=>{
    if(idx>=queue.length)return true;
    const item=queue[idx++];
    return postSubmission(item).then(res=>{
      if(res.kind==='ok'){
        SAVE.pendingSubs=(SAVE.pendingSubs||[]).filter(p=>p.submission_id!==item.submission_id);
        persist();
        return next();
      }
      if(res.kind==='permanent'){
        // permanently rejected item: drop it and keep flushing the rest instead of head-of-line blocking
        SAVE.pendingSubs=(SAVE.pendingSubs||[]).filter(p=>p.submission_id!==item.submission_id);
        persist();
        return next();
      }
      return false;                 // transient: stop and retry later
    }).catch(()=>false);
  };
  return Promise.resolve().then(next).finally(()=>{_flushing=false;});
}
window.addEventListener('online',()=>{
  if(SAVE.pendingSubs&&SAVE.pendingSubs.length){
    Promise.resolve(refreshLeaderboard()).then(()=>flushPendingSubs());
  }
});
function updateGhost(){
  const tr=G.ghostTrace;
  if(G.state!=='play'||!SAVE.showGhost||!Array.isArray(tr)||tr.length<2){
    G.ghostValid=false;return;
  }
  const t=G.runTime;
  if(t<tr[0][0]||t>tr[tr.length-1][0]){G.ghostValid=false;return;}
  while(G.ghostIdx<tr.length-1&&tr[G.ghostIdx+1][0]<=t)G.ghostIdx++;
  while(G.ghostIdx>0&&tr[G.ghostIdx][0]>t)G.ghostIdx--;
  const a=tr[G.ghostIdx],b=tr[Math.min(G.ghostIdx+1,tr.length-1)];
  const span=Math.max(0.0001,b[0]-a[0]),u=clamp((t-a[0])/span,0,1);
  G.ghostZ=lerp(a[1],b[1],u);G.ghostLat=lerp(a[2],b[2],u);G.ghostValid=true;
  G.ghostDelta=G.dist-G.ghostZ;
  const latSpeed=(b[2]-a[2])/span, fwdSpeed=(b[1]-a[1])/span;
  G.ghostSlip=clamp(Math.atan2(latSpeed,Math.max(5,fwdSpeed)),-0.5,0.5);
  G.ghostRoll=clamp(-latSpeed*0.016,-0.2,0.2);
}
function checkMissions(){
  for(const m of MISSIONS){
    const tier=missionTier(m.id);
    if(m.check(tier)){
      SAVE.missions[m.id]=tier+1;
      SAVE.totals.dist+=m.reward*(tier+1);
      persist();
      toast('MISSION T'+(tier+1)+' · '+m.name+'  +'+(m.reward*(tier+1))+' M CAREER',2600);
      showFlash('MISSION COMPLETE');
    }
  }
}
function missionProgress(m,tier){return clamp(typeof m.progress==='function'?m.progress(tier):0,0,1);}
function missionSummaryHTML(){
  let h='';
  for(const m of MISSIONS){
    const tier=missionTier(m.id),p=missionProgress(m,tier);
    h+='<div>'+esc(m.name)+' · '+(p>=1?'T'+(tier+1)+' READY':Math.round(p*100)+'%')+'</div>';
  }
  return h;
}
function updateMenuMissions(){const box=document.getElementById('menuMissions');if(box)box.innerHTML=missionSummaryHTML();}
function recordRun(){
  const prevBest=SAVE.best.score;
  const rec={name:(SAVE.name||'ANON').slice(0,12),score:G.score,dist:Math.floor(G.dist),
             city:activeCity().id,skin:activeSkin().id,ts:Date.now()};
  if(G.dailyMode&&G.daily)rec.daily=G.daily;
  SAVE.totals.dist+=Math.floor(G.dist);SAVE.totals.score+=G.score;SAVE.totals.runs++;
  SAVE.best.score=Math.max(SAVE.best.score,G.score);
  SAVE.best.dist=Math.max(SAVE.best.dist,Math.floor(G.dist));
  SAVE.best.combo=Math.max(SAVE.best.combo||0,G.combo);
  if(G.trace&&G.trace.length>=2){
    const copy=G.trace.slice(0,1200).map(p=>p.slice());
    if(G.dailyMode&&G.daily){
      if(G.score>(SAVE.dailyGhostScore||0)){SAVE.dailyGhost=copy;SAVE.dailyGhostDate=G.daily;SAVE.dailyGhostScore=G.score;}
    }else if(G.score>prevBest) SAVE.ghost=copy;
  }
  SAVE.scores.push(rec);
  SAVE.scores.sort((a,b)=>b.score-a.score);
  SAVE.scores=SAVE.scores.slice(0,12);
  persist();
  return rec;
}
