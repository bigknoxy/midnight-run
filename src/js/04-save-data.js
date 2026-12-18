/* ============================================================
   PLAYER DATA — persistent save, car skins, unlockable cities
   ============================================================ */
const SKINS=[
  {id:'noir', name:'MIDNIGHT NOIR', unlock:0,     body:[0.030,0.032,0.040], glass:[0.030,0.055,0.085], tail:[1.00,0.10,0.13], accent:[0.25,0.85,1.00],engine:{pitch:1.00,wave:'sawtooth'}},
  {id:'vapor',name:'VAPOR WAVE',    unlock:2500,  body:[0.045,0.095,0.150], glass:[0.090,0.200,0.280], tail:[1.00,0.22,0.42], accent:[0.30,0.90,1.00],engine:{pitch:1.08,wave:'sawtooth'}},
  {id:'ember',name:'EMBER',         unlock:7000,  body:[0.115,0.035,0.018], glass:[0.240,0.075,0.035], tail:[1.00,0.28,0.05], accent:[1.00,0.55,0.15],engine:{pitch:0.92,wave:'square'}},
  {id:'ghost',name:'GHOST PEARL',   unlock:16000, body:[0.150,0.160,0.180], glass:[0.090,0.110,0.150], tail:[0.95,0.12,0.20], accent:[0.90,0.95,1.00],engine:{pitch:1.12,wave:'triangle'}},
  {id:'toxic',name:'TOXIC',         unlock:32000, body:[0.025,0.085,0.045], glass:[0.040,0.170,0.090], tail:[0.25,1.00,0.55], accent:[0.25,1.00,0.70],engine:{pitch:1.04,wave:'sawtooth'}}
];
const CITIES=[
  {id:'neo',name:'NEO-TOKYO',unlock:0,
   neon:[[1.0,0.20,0.55],[0.25,0.85,1.0],[1.0,0.72,0.18],[0.62,0.35,1.0],[0.25,1.0,0.70],[1.0,0.35,0.20]],
   fog:[0.040,0.052,0.105],lamp:[1.0,0.72,0.36],sky:[0.30,0.10,0.22],sky2:[0.05,0.12,0.26],build:[1.00,1.00,1.00],wet:0.95,traffic:1.00},
  {id:'kowloon',name:'KOWLOON DEEP',unlock:5000,
   neon:[[1.0,0.55,0.12],[0.20,0.90,0.55],[1.0,0.85,0.25],[0.95,0.25,0.10],[0.20,0.85,0.85],[1.0,0.45,0.12]],
   fog:[0.052,0.038,0.028],lamp:[1.0,0.80,0.45],sky:[0.35,0.16,0.06],sky2:[0.10,0.14,0.20],build:[1.00,0.92,0.82],wet:0.80,traffic:1.15},
  {id:'shibuya',name:'SHIBUYA RAIN',unlock:12000,
   neon:[[0.45,0.35,1.0],[0.20,0.55,1.0],[0.90,0.30,0.95],[0.30,0.90,0.98],[0.60,0.50,1.0],[0.95,0.45,0.70]],
   fog:[0.028,0.034,0.075],lamp:[0.72,0.82,1.0],sky:[0.16,0.12,0.38],sky2:[0.08,0.16,0.34],build:[0.88,0.92,1.00],wet:1.00,traffic:1.05},
  {id:'offshore',name:'OFFSHORE MILE',unlock:25000,
   neon:[[0.20,1.0,0.85],[0.10,0.70,1.0],[0.90,1.0,0.60],[1.0,0.90,0.40],[0.30,1.0,0.95],[0.60,1.0,0.75]],
   fog:[0.018,0.052,0.058],lamp:[0.80,0.95,0.95],sky:[0.08,0.30,0.34],sky2:[0.05,0.18,0.28],build:[0.90,1.00,0.98],wet:0.65,traffic:0.90}
];
const MISSIONS=[
  {id:'commuter',name:'COMMUTER',desc:'Cover 1,000 m in one run',reward:250,
   progress:t=>clamp(G.dist/(1000*(t+1)),0,1),check:t=>G.dist>=1000*(t+1)},
  {id:'chain',name:'NEAR-MISS MASTER',desc:'Land 3 near misses in one run',reward:400,
   progress:t=>clamp(G.runStats.nearMisses/(3*(t+1)),0,1),check:t=>G.runStats.nearMisses>=3*(t+1)},
  {id:'nitro',name:'AFTERBURNER',desc:'Use nitrous for 2 s in one run',reward:350,
   progress:t=>clamp(G.runStats.boostTime/(2*(t+1)),0,1),check:t=>G.runStats.boostTime>=2*(t+1)},
  {id:'speed',name:'CENTURY CLUB',desc:'Reach 180 km/h',reward:300,
   progress:t=>clamp(G.topSpeed/(50+10*t),0,1),check:t=>G.topSpeed>=50+10*t}
];
function missionTier(id){const v=SAVE&&SAVE.missions?SAVE.missions[id]:0;return Number.isFinite(Number(v))?Math.max(0,Math.floor(Number(v))):0;}
const SAVE_KEY='mr.save.v2';
const DEFAULT_SAVE={version:2,name:'',units:'kmh',skin:0,city:0,muted:false,bloom:true,
  touchTutorial:false,touchSensitivity:'normal',leftHanded:false,autoAccelerate:true,
  volume:0.85,musicVolume:0.7,reduceMotion:!!(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches),showGhost:true,
  missions:{},ghost:null,dailyGhost:null,dailyGhostDate:'',dailyGhostScore:0,pendingSubs:[],
  best:{score:0,dist:0,combo:0},totals:{dist:0,score:0,runs:0},scores:[]};
const CALL_ADJ=['NIGHT','NEON','GHOST','MIDNIGHT','CHROME','VAPOR','ECHO','SOLAR','LUNAR','TURBO','NOVA','RAZOR','SHADOW','PULSE','COBALT','AMBER'];
const CALL_NOUN=['FOX','WOLF','HAWK','RUNNER','DRIVER','RIDER','SPARK','STORM','BLADE','COMET','PHANTOM','TIGER','RAVEN','VIPER','ACE','GLIDER'];
function cleanCallsign(v){return String(v==null?'':v).toUpperCase().replace(/[^A-Z0-9 _-]/g,'').trim().slice(0,12);}
function randomCallsign(){
  const pick=a=>a[Math.floor(Math.random()*a.length)];
  const adj=pick(CALL_ADJ), noun=pick(CALL_NOUN);
  const digits=String(100+Math.floor(Math.random()*900)).slice(0,3);
  const opts=[];
  const combo=(Math.random()<0.5?adj+' '+noun:adj+noun);
  if(combo.length<=12)opts.push(combo);
  if(adj.length<=7)opts.push(adj.slice(0,7)+'-'+digits);
  if(noun.length<=8)opts.push(noun.slice(0,8)+String(10+Math.floor(Math.random()*90)));
  if(adj.length<=6)opts.push(adj+digits);
  return cleanCallsign(pick(opts.length?opts:['RUNNER'+digits]))||'RUNNER'+digits;
}
function freshSave(){const d=JSON.parse(JSON.stringify(DEFAULT_SAVE)); d.name=randomCallsign(); return d;}
function sanitiseSave(s,fallbackName){
  const d=freshSave();
  d.version=2;
  if(fallbackName){const n=cleanCallsign(fallbackName); if(n)d.name=n;}
  if(!s||typeof s!=='object'||Array.isArray(s))return d;
  if(typeof s.name==='string'){const n=cleanCallsign(s.name); if(n)d.name=n;}
  if(s.units==='kmh'||s.units==='mph')d.units=s.units;
  if(typeof s.muted==='boolean')d.muted=s.muted;
  if(typeof s.bloom==='boolean')d.bloom=s.bloom;
  if(typeof s.touchTutorial==='boolean')d.touchTutorial=s.touchTutorial;
  if(s.touchSensitivity==='low'||s.touchSensitivity==='normal'||s.touchSensitivity==='high')d.touchSensitivity=s.touchSensitivity;
  if(typeof s.leftHanded==='boolean')d.leftHanded=s.leftHanded;
  if(typeof s.autoAccelerate==='boolean')d.autoAccelerate=s.autoAccelerate;
  if(Number.isFinite(s.volume))d.volume=clamp(Number(s.volume),0,1);
  if(Number.isFinite(s.musicVolume))d.musicVolume=clamp(Number(s.musicVolume),0,1);
  if(typeof s.reduceMotion==='boolean')d.reduceMotion=s.reduceMotion;
  if(typeof s.showGhost==='boolean')d.showGhost=s.showGhost;
  if(s.missions&&typeof s.missions==='object'&&!Array.isArray(s.missions)){
    for(const m of MISSIONS){
      const v=s.missions[m.id];
      if(v===true)d.missions[m.id]=1;
      else if(Number.isFinite(Number(v))&&Number(v)>0)d.missions[m.id]=Math.min(50,Math.floor(Number(v)));
    }
  }
  function cleanGhost(arr){
    const g=[];
    if(Array.isArray(arr)){
      for(const p of arr.slice(0,1200)){
        if(Array.isArray(p)&&p.length>=3&&Number.isFinite(Number(p[0]))&&Number.isFinite(Number(p[1]))&&Number.isFinite(Number(p[2]))){
          g.push([Math.max(0,Number(p[0])),Number(p[1]),clamp(Number(p[2]),-20,20)]);
        }
      }
    }
    return g.length>=2?g:null;
  }
  d.ghost=cleanGhost(s.ghost);
  d.dailyGhost=cleanGhost(s.dailyGhost);
  if(typeof s.dailyGhostDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s.dailyGhostDate))d.dailyGhostDate=s.dailyGhostDate;
  if(Number.isFinite(Number(s.dailyGhostScore)))d.dailyGhostScore=Math.max(0,Math.round(Number(s.dailyGhostScore)));
  if(Array.isArray(s.pendingSubs)){
    d.pendingSubs=[];
    for(const p of s.pendingSubs.slice(0,3)){
      if(!p||typeof p!=='object'||Array.isArray(p))continue;
      const sc=Number(p.score), di=Number(p.dist);
      if(!Number.isFinite(sc)||sc<0||!Number.isFinite(di)||di<0)continue;
      const sid=String(p.submission_id||'').replace(/[^A-Za-z0-9_-]/g,'').slice(0,64);
      if(!sid)continue;
      d.pendingSubs.push({name:cleanCallsign(p.name||'ANON')||'ANON',score:Math.max(0,Math.round(sc)),
        dist:Math.max(0,Math.round(di)),city:String(p.city||'').slice(0,16),skin:String(p.skin||'').slice(0,16),
        daily:/^\d{4}-\d{2}-\d{2}$/.test(String(p.daily||''))?String(p.daily):'',
        submission_id:sid,ts:Number.isFinite(Number(p.ts))?Number(p.ts):0});
    }
  }
  if(Number.isFinite(s.skin))d.skin=clamp(Math.round(s.skin),0,SKINS.length-1);
  if(Number.isFinite(s.city))d.city=clamp(Math.round(s.city),0,CITIES.length-1);
  if(s.best&&typeof s.best==='object'){
    if(Number.isFinite(s.best.score))d.best.score=Math.max(0,Math.round(s.best.score));
    if(Number.isFinite(s.best.dist))d.best.dist=Math.max(0,Math.round(s.best.dist));
    if(Number.isFinite(s.best.combo))d.best.combo=Math.max(0,Math.round(s.best.combo));
  }
  if(s.totals&&typeof s.totals==='object'){
    ['dist','score','runs'].forEach(k=>{if(Number.isFinite(s.totals[k]))d.totals[k]=Math.max(0,Math.round(s.totals[k]));});
  }
  if(Array.isArray(s.scores)){
    d.scores=s.scores
      .filter(e=>e&&typeof e==='object'&&Number.isFinite(Number(e.score)))
      .map(e=>({name:String(e.name||'ANON').slice(0,12),
                score:Math.max(0,Math.round(Number(e.score))),
                dist:Number.isFinite(Number(e.dist))?Math.max(0,Math.round(Number(e.dist))):0,
                city:String(e.city||'').slice(0,16),
                skin:String(e.skin||'').slice(0,16),
                daily:(typeof e.daily==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(e.daily))?e.daily:'',
                submission_id:(typeof e.submission_id==='string')?e.submission_id.replace(/[^A-Za-z0-9_-]/g,'').slice(0,64):'',
                ts:Number.isFinite(Number(e.ts))?Number(e.ts):0}))
      .sort((a,b)=>b.score-a.score).slice(0,12);
  }
  if(d.totals.dist<SKINS[d.skin].unlock)d.skin=0;
  if(d.totals.dist<CITIES[d.city].unlock)d.city=0;
  return d;
}
let _nameNeedsPersist=false;
function loadSave(){
  let s=null;
  try{const raw=localStorage.getItem(SAVE_KEY); if(raw)s=JSON.parse(raw);}catch(e){s=null;}
  if(!s||typeof s!=='object'||Array.isArray(s)){
    _nameNeedsPersist=true;
    const d=sanitiseSave(null);
    migrateLegacy(d);
    return d;
  }
  if(typeof s.name!=='string'||!cleanCallsign(s.name))_nameNeedsPersist=true;
  const d=sanitiseSave(s);
  migrateLegacy(d);
  return d;
}
function migrateLegacy(d){
  try{
    const legacy=parseInt(localStorage.getItem('mr_best')||'0')||0;
    const legacyScore=parseInt(localStorage.getItem('mr_score')||'0')||0;
    if(legacy>d.best.dist)d.best.dist=legacy;
    if(legacyScore>d.best.score)d.best.score=legacyScore;
  }catch(e){}
}
let _persistWarned=false;
let SAVE=loadSave();
if(_nameNeedsPersist)persist();
function persist(){
  try{localStorage.setItem(SAVE_KEY,JSON.stringify(SAVE));return true;}
  catch(e){
    // storage full/blocked: shed the largest optional payload (ghost) and retry once
    if(SAVE.ghost){
      const ghost=SAVE.ghost;SAVE.ghost=null;
      try{localStorage.setItem(SAVE_KEY,JSON.stringify(SAVE));toast('storage full - ghost cleared to save progress');return true;}
      catch(e2){SAVE.ghost=ghost;}
    }
    if(!_persistWarned){_persistWarned=true;try{toast('storage unavailable - progress may not save');}catch(e3){}}
    return false;
  }
}
function exportSave(){return JSON.stringify(SAVE);}
function importSave(text){
  try{
    if(typeof text!=='string'||text.length>65536)return false;
    const obj=JSON.parse(text);
    if(!obj||typeof obj!=='object'||Array.isArray(obj))return false;
    const known=['name','units','skin','city','muted','bloom','best','totals','scores'];
    if(!known.some(k=>Object.prototype.hasOwnProperty.call(obj,k)))return false;
    SAVE=sanitiseSave(obj,SAVE.name);
    SAVE.pendingSubs=[];                 // never import queued submissions from untrusted JSON
    document.body.classList.toggle('lefty',!!SAVE.leftHanded);
    persist();
    applyAudioSettings();
    applyCity(); rebuildCarMesh();
    lastHud.b=-1; lastHud.ul=null; lastHud.d=-1; lastHud.s=-1; lastHud.gear=-1; lastHud.rpm=-1;
    updateHUD(0);
    const best=document.getElementById('best');
    if(best)best.textContent='PERSONAL BEST — '+SAVE.best.dist+' M · '+SAVE.best.score+' PTS';
    return true;
  }catch(e){return false;}
}
function unlockedSkin(i){return SAVE.totals.dist>=SKINS[i].unlock;}
function unlockedCity(i){return SAVE.totals.dist>=CITIES[i].unlock;}
function activeSkin(){return SKINS[clamp(SAVE.skin|0,0,SKINS.length-1)];}
function activeCity(){return CITIES[clamp(SAVE.city|0,0,CITIES.length-1)];}

