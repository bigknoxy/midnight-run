/* ============================================================
   MAIN UPDATE
   ============================================================ */
function distanceScorePerMetre(speed){
  return 2.4*(0.5+0.5*Math.pow(clamp(speed/MAXS,0,1),2));
}
function update(dt){
  G.time+=dt;
  const c=G.car;
  const playing=G.state==='play'&&!G.paused;
  const menu=G.state==='menu';
  const gp=playing?readGamepad():null;
  let throttle=0,brake=0,steerIn=0,steerRate=7.5;
  if(playing){
    const autoThrottle=IS_TOUCH&&SAVE.autoAccelerate;
    throttle=Math.max((keys.KeyW||keys.ArrowUp||autoThrottle)?1:0, gp?clamp(gp.throttle,0,1):0);
    brake=Math.max((keys.KeyS||keys.ArrowDown)?1:0, gp?clamp(gp.brake,0,1):0);
    const tLeft=!!(touchKeys.KeyA||touchKeys.ArrowLeft), tRight=!!(touchKeys.KeyD||touchKeys.ArrowRight);
    const touchSteer=(tRight?1:0)-(tLeft?1:0);
    const keySteer=((keys.KeyD||keys.ArrowRight)?1:0)-((keys.KeyA||keys.ArrowLeft)?1:0);
    const nonTouchSteer=clamp(keySteer-touchSteer,-1,1);
    steerIn=clamp(nonTouchSteer+(gp?gp.steer:0)+touchSteer,-1,1);
    if(touchSteer!==0){
      const tsens=SAVE.touchSensitivity==='low'?0.7:(SAVE.touchSensitivity==='high'?1.4:1);
      steerRate=7.5*tsens;
    }
  }else if(menu){
    throttle=1;
    steerIn=clamp(-c.lat*0.10+Math.sin(G.time*0.25)*0.16,-1,1);
  }
  // ---- longitudinal ----
  let acc=0;
  if(brake>0)acc-=30*brake;
  else if(throttle>0)acc+=24.0*(1-0.58*clamp(c.speed/MAXS,0,1))*throttle;
  acc-=c.speed*0.11;
  acc-=0.8;
  const wantBoost=playing&&!brake&&(keys.Space||(gp&&gp.nitro))&&c.boost>(c.boosting?0.4:8)&&(throttle>0||c.speed>2);
  if(wantBoost&&!c.boosting)audio.boostStart();
  c.boosting=wantBoost;
  if(c.boosting){
    G.runStats.boostTime+=dt;
    const fx=Math.sin(c.yaw),fz=Math.cos(c.yaw),rx=-Math.cos(c.yaw),rz=Math.sin(c.yaw);
    G.boostAcc+=dt*36;
    while(G.boostAcc>=1){
      G.boostAcc-=1;
      const side=Math.random()<0.5?-1:1;
      const ex=c.wx-fx*2.3+rx*0.42*side, ez=c.wz-fz*2.3+rz*0.42*side;
      spawnParticle(ex-fx*(0.6+Math.random()*1.4)+rx*(Math.random()-0.5)*0.4,c.wy+0.38+Math.random()*0.2,
        ez-fz*(0.6+Math.random()*1.4)+rz*(Math.random()-0.5)*0.4,
        -fx*(6+Math.random()*8)+rx*(Math.random()-0.5)*3,0.6+Math.random()*1.6,
        -fz*(6+Math.random()*8)+rz*(Math.random()-0.5)*3,
        0.35+Math.random()*0.3,0.35,[0.5,0.85,1.0],'ember');
    }
  }else G.boostAcc=0;
  if(wantBoost){
    acc+=31;c.boost=Math.max(0,c.boost-33*dt);
    G.boostFlash=Math.min(1,G.boostFlash+dt*4);
    if(c.boost<=0.4)showFlash('NITROUS DEPLETED');
  }else{
    c.boost=Math.min(100,c.boost+4*dt);
    G.boostFlash=Math.max(0,G.boostFlash-dt*2.5);
  }
  const MIN_CRUISE=26;
  if(playing&&G.runTime>1.2&&c.speed<MIN_CRUISE)acc+=(MIN_CRUISE-c.speed)*8;
  c.speed+=acc*dt;
  if(wantBoost)c.speed=clamp(c.speed,0,BOOSTMAX);
  else{
    if(c.speed>MAXS)c.speed-=(c.speed-MAXS)*Math.min(1,dt*1.4);   // aerodynamic bleed, no single-frame snap
    c.speed=clamp(c.speed,0,BOOSTMAX);
  }
  // ---- steering / drift ----
  c.steer=clamp(c.steer+(steerIn-c.steer)*Math.min(1,dt*steerRate),-1,1);
  const absS=Math.abs(c.steer);
  const driftAmt=smoothstep(0.30,0.95,absS)*smoothstep(24,62,c.speed);
  const grip=1-driftAmt*0.28;
  const maxLat=(5.0+c.speed*0.34)*grip;
  const targetLat=c.steer*maxLat;
  c.latVel=clamp(c.latVel+(targetLat-c.latVel)*Math.min(1,dt*(2.4+7.0*grip)),-34,34);
  c.lat+=c.latVel*dt;
  c.slip=clamp(Math.atan2(c.latVel,Math.max(c.speed,5))*(0.30+0.70*driftAmt),-0.55,0.55);
  // ---- barriers ----
  let wallHit=false;
  const lim=ROAD_HW-0.92;
  if(Math.abs(c.lat)>lim){
    wallHit=true;
    const s=Math.sign(c.lat);
    c.lat=s*lim;
    c.latVel*=-0.18;
    c.speed-=Math.min(c.speed,22*dt);
    G.shake=Math.max(G.shake,0.35);
    if(G.combo>0){G.combo=0;G.comboTimer=0;}
    if(Math.random()<0.45){
      const fr=roadFrame(c.z,frameB);
      spawnParticle(c.wx,c.wy+0.5,c.wz,(Math.random()-0.5)*6,2+Math.random()*3,-4-Math.random()*8,0.35,0.16,[1.0,0.7,0.2],'spark');
    }
    if(Math.abs(c.latVel)>2)audio.scrape();
  }
  if(playing&&!wallHit&&driftAmt>0.2&&Math.abs(c.latVel)>1){
    G.bonus+=90*driftAmt*dt;
    c.boost=Math.min(100,c.boost+18*driftAmt*dt);
  }
  // ---- world position ----
  const zPrev=c.z;
  c.z+=c.speed*dt;
  G.dist=c.z;
  if(playing)G.distScore+=c.speed*dt*distanceScorePerMetre(c.speed);
  updateAtmosphere();
  carWorld(c);
  const fr=roadFrame(c.z,frameA);
  c.yaw=fr.yaw-c.slip;
  c.roll=clamp(-c.latVel*0.016-(c.speed*0.00045*Math.sin(G.time*5.2)),-0.20,0.20);
  c.pitch=fr.pitch-(acc>0?Math.min(acc,20)*0.0028:0)-(brake?0.030:0);
  c.wheelSpin+=c.speed/0.365*dt;
  c.steerAngle=c.steer*0.40;
  if(playing){
    // ---- boost strips ----
    for(const B of world.boosts){
      if(B.hit)continue;
      const swept=zPrev<=B.z+2.2&&c.z>=B.z-2.2;
      if((swept||Math.abs(B.z-c.z)<1.6)&&Math.abs(B.lat-c.lat)<1.7){
        B.hit=true;
        c.speed=Math.min(BOOSTMAX,c.speed+12);
        c.boost=Math.min(100,c.boost+22);
        G.boostFlash=Math.min(1,G.boostFlash+0.6);
        G.bonus+=150;
        blip(880,0.16,'square',0.12,1400);
        showFlash('BOOST STRIP  +150');
        for(let k=0;k<8;k++)spawnParticle(c.wx+(Math.random()-0.5)*2,c.wy+0.4,c.wz-1-Math.random()*2,
          (Math.random()-0.5)*4,1.2+Math.random()*2.4,-3-Math.random()*5,0.3+Math.random()*0.25,0.14,[1.0,0.85,0.35],'ember');
        break;
      }
    }
    G.runTime+=dt;G.traceAcc+=dt;
    while(G.traceAcc>=0.25&&G.trace.length<1200){
      G.trace.push([+G.runTime.toFixed(2),+c.z.toFixed(2),+c.lat.toFixed(3)]);
      G.traceAcc-=0.25;
    }
    updateGhost();
  }
  // ---- traffic ----
  updateTraffic(dt);
  if(playing){
    for(const t of G.traffic){
      const dz=t.z-c.z, dl=t.lat-c.lat;
      if(Math.abs(dz)<4.35&&Math.abs(dl)<1.85){ crash(); return; }
      if(!t.passed&&dz<0){
        t.passed=true;
        const adl=Math.abs(dl);
        if(adl>=1.85&&adl<2.85){
          const graze=adl<2.30;
          G.runStats.nearMisses++;
          G.combo=Math.min(9,G.combo+1);
          G.comboTimer=3.2;
          const pts=Math.round(200*(0.6+c.speed/MAXS)*(graze?1.5:1))*G.combo;
          G.bonus+=pts;
          c.boost=Math.min(100,c.boost+14);
          audio.nearMiss();
          showFlash((graze?'GRAZE  +':'NEAR MISS  +')+pts);
          for(let k=0;k<6;k++){
            spawnParticle(c.wx+c.rx*Math.sign(dl)*1.15+c.fx*1.2,c.wy+0.8,c.wz+c.rz*Math.sign(dl)*1.15+c.fz*1.2,
              (Math.random()-0.5)*5,1+Math.random()*3,(Math.random()-0.5)*5,0.28,0.14,[1.0,0.85,0.4],'spark');
          }
        }
      }
    }
  }
  // ---- tyre smoke while drifting ----
  if(driftAmt>0.25&&c.speed>22&&Math.random()<dt*46){
    for(let s=-1;s<=1;s+=2){
      const wx=c.wx+fr.rx*s*0.92-fr.tx*1.42, wz=c.wz+fr.rz*s*0.92-fr.tz*1.42;
      spawnParticle(wx,fr.cy+0.22,wz,(Math.random()-0.5)*2.4,0.7+Math.random()*1.1,-2-Math.random()*4,
        0.55+Math.random()*0.5,0.45+Math.random()*0.3,[0.30,0.32,0.40],'smoke');
    }
  }
  updateParticles(dt);
  // ---- combo decay ----
  if(G.comboTimer>0){G.comboTimer-=dt;if(G.comboTimer<=0)G.combo=0;}
  // ---- score ----
  G.score=Math.floor(G.distScore+G.bonus);
  if(c.speed>G.topSpeed)G.topSpeed=c.speed;
  if(playing)checkMissions();
  G.flash=Math.max(0,G.flash-dt*2.2);
  // ---- chunk streaming ----
  const chunk=Math.floor(c.z/CHUNK);
  if(chunk!==builtChunk){
    builtChunk=chunk;
    buildWorld(chunk-2,chunk+26);
    buildProps();buildBuildings();buildSigns();
  }
  const roadFrom=Math.floor((c.z-70)/6)*6;
  if(roadFrom!==roadFromBuilt){roadFromBuilt=roadFrom;buildRoad(roadFrom,roadFrom+624);}
  // gear is derived from speed even when Web Audio is unavailable
  let gi=0;
  for(let i=0;i<gearBounds.length-1;i++)if(c.speed>=gearBounds[i])gi=i;
  if(gi>gearIdx){if(c.speed>4&&audio.ready)audio.gearShift(true);gearIdx=gi;}
  else if(gi<gearIdx){if(c.speed>4&&audio.ready)audio.gearShift(false);gearIdx=gi;}
  updateCamera(dt);
  updateAudio(dt);
  if(G.musicOn&&audio.ready)musicTick();
}

/* ---------- crash ---------- */
function crash(){
  if(G.state!=='play')return;
  G.state='crash';
  clearInputs();
  const c=G.car;
  carWorld(c);
  G.flash=1.0;G.shake=1.2;
  audio.impact();
  for(let k=0;k<46;k++){
    const a=Math.random()*TAU,e=Math.random()*Math.PI;
    const sp=4+Math.random()*22;
    spawnParticle(c.wx+Math.cos(a)*0.6,c.wy+0.8,c.wz+Math.sin(a)*0.6,
      Math.cos(a)*Math.cos(e)*sp,Math.sin(e)*sp*0.9+4,Math.sin(a)*Math.cos(e)*sp,
      0.5+Math.random()*0.9,0.2+Math.random()*0.35,[1.0,0.55+Math.random()*0.3,0.15],'spark');
  }
  for(let k=0;k<22;k++){
    spawnParticle(c.wx+(Math.random()-0.5)*2,c.wy+0.6+Math.random(),c.wz+(Math.random()-0.5)*2,
      (Math.random()-0.5)*4,1+Math.random()*2,(Math.random()-0.5)*4,1.0+Math.random()*0.8,0.8,[0.26,0.27,0.33],'smoke');
  }
  c.speed=0;c.latVel=0;c.boosting=false;
  const beforeS=SKINS.map((_,i)=>unlockedSkin(i));
  const beforeC=CITIES.map((_,i)=>unlockedCity(i));
  const prevBestScore=SAVE.best.score;
  recordRun();
  const bestDelta=G.score-prevBestScore;
  const parts=[bestDelta>0?('NEW BEST +'+bestDelta+' PTS'):(Math.abs(bestDelta)+' PTS FROM BEST'),
               Math.floor(G.dist)+' m', G.runStats.nearMisses+' NEAR MISS'+(G.runStats.nearMisses===1?'':'ES')];
  let nextUnlock=null;
  for(const sk of SKINS)if(SAVE.totals.dist<sk.unlock&&(!nextUnlock||sk.unlock<nextUnlock.at))nextUnlock={name:sk.name,at:sk.unlock};
  for(const ct of CITIES)if(SAVE.totals.dist<ct.unlock&&(!nextUnlock||ct.unlock<nextUnlock.at))nextUnlock={name:ct.name,at:ct.unlock};
  parts.push('MAX CHAIN x'+(SAVE.best.combo||0));
  parts.push(nextUnlock?('NEXT: '+nextUnlock.name+' · '+SAVE.totals.dist+'/'+nextUnlock.at+' m'):'ALL SKINS & CITIES UNLOCKED');
  const nm=MISSIONS.find(m=>missionProgress(m,missionTier(m.id))<1);
  if(nm)parts.push('MISSION '+nm.name+' '+Math.round(missionProgress(nm,missionTier(nm.id))*100)+'%');
  document.getElementById('crashExtra').textContent=parts.join(' · ');
  document.getElementById('crashNormal').hidden=!G.dailyMode;
  const unlockedNames=[];
  for(let i=0;i<SKINS.length;i++)if(!beforeS[i]&&unlockedSkin(i))unlockedNames.push(SKINS[i].name);
  for(let i=0;i<CITIES.length;i++)if(!beforeC[i]&&unlockedCity(i))unlockedNames.push(CITIES[i].name);
  if(unlockedNames.length)toast('UNLOCKED · '+unlockedNames.join(' · '),3600);
  document.getElementById('cDist').textContent=Math.floor(G.dist)+' m';
  document.getElementById('cScore').textContent=G.score;
  document.getElementById('cTop').textContent=fmtSpeed(G.topSpeed)+' '+unitLabel();
  document.getElementById('crash').classList.add('on');
  document.getElementById('combo').classList.remove('on');
  syncBodyClass();
}

/* ---------- start / restart ---------- */
function toMenu(){
  G.state='menu'; G.paused=false;
  clearInputs(); updateMenuMissions();
  document.getElementById('crash').classList.remove('on');
  document.getElementById('hud').classList.remove('on');
  document.getElementById('menu').classList.remove('hidden');
  syncBodyClass();
  document.getElementById('best').textContent='PERSONAL BEST — '+SAVE.best.dist+' M · '+SAVE.best.score+' PTS';
}
function audioResume(){if(audio.ctx){try{const p=audio.ctx.resume();if(p&&p.catch)p.catch(()=>{});}catch(e){}}}
function audioSuspend(){if(audio.ctx){try{const p=audio.ctx.suspend();if(p&&p.catch)p.catch(()=>{});}catch(e){}}}
function utcDateStr(now){
  return new Date(now===undefined?Date.now():now).toISOString().slice(0,10);
}
function dailySeed(date){
  let h=2166136261;
  for(let i=0;i<date.length;i++){h^=date.charCodeAt(i);h=Math.imul(h,16777619);}
  return (h|0)||1;
}
function startGame(opts){
  if(!GL_OK)return;
  const daily=!!(opts&&opts.daily);
  initAudio();
  if(audio.ctx&&audio.ctx.state!=='running')audioResume();
  clearInputs();
  G.state='play';G.paused=false;
  G.dist=0;G.score=0;G.bonus=0;G.distScore=0;G.combo=0;G.comboTimer=0;G.topSpeed=0;G.flash=0;G.shake=0;
  G.dailyMode=daily;G.daily=daily?utcDateStr():'';
  updateAtmosphere();
  G.runTime=0;G.runStats={nearMisses:0,boostTime:0};
  G.trace=[[0,0,0]];G.traceAcc=0;G.ghostIdx=0;G.ghostValid=false;G.ghostDelta=0;
  G.ghostTrace=daily?(SAVE.dailyGhostDate===G.daily?SAVE.dailyGhost:null):SAVE.ghost;
  const c=G.car;
  c.z=0;c.lat=START_LANE;c.speed=0;c.latVel=0;c.steer=0;c.boost=100;c.boosting=false;c.slip=0;c.roll=0;c.pitch=0;
  G.traffic.length=0;G.particles.length=0;cam.init=false;roadFromBuilt=-99999;G.boostAcc=0;
  rngState=daily?dailySeed(G.daily):(((Math.random()*0x7fffffff)|0)||1);
  builtChunk=-99999;
  spawnTraffic(true);
  if(daily)toast('DAILY RUN · '+G.daily,2600);
  document.getElementById('menu').classList.add('hidden');
  document.getElementById('crash').classList.remove('on');
  document.getElementById('hud').classList.add('on');
  setPanel(null);
  if(maybeShowTutorial())setPaused(true);
  document.getElementById('best').textContent='PERSONAL BEST — '+SAVE.best.dist+' M · '+SAVE.best.score+' PTS';
  updateMenuMissions();
}
document.getElementById('menu').addEventListener('click',e=>{
  if(e.target.closest('#menuSettings')||e.target.closest('#menuScores')||e.target.closest('#menuDaily')||e.target.closest('#menuGarage'))return;
  startGame({daily:false});
});
document.getElementById('menuDaily').addEventListener('click',e=>{e.stopPropagation();startGame({daily:true});});
document.getElementById('menuGarage').addEventListener('click',e=>{e.stopPropagation();setPanel('garage');});
document.getElementById('menuSettings').addEventListener('click',e=>{e.stopPropagation();setPanel('settings');});
function openMenuScores(e){e.stopPropagation();setPanel('scores');
  refreshLeaderboard().then(()=>{if(PANEL==='scores')renderPanel('scores');});}
document.getElementById('menuScores').addEventListener('click',openMenuScores);
document.getElementById('btnPause').addEventListener('click',()=>{
  if(G.state!=='play')return;
  setPaused(true); setPanel('pause');
});
document.getElementById('btnScores').addEventListener('click',()=>{
  if(G.state==='play')setPaused(true);
  setPanel('scores');
  refreshLeaderboard().then(()=>{if(PANEL==='scores')renderPanel('scores');});
});
document.getElementById('crashRetry').addEventListener('click',e=>{e.stopPropagation();if(G.state==='crash')startGame({daily:!!G.dailyMode});});
document.getElementById('crashSubmit').addEventListener('click',e=>{e.stopPropagation();SCORES_TAB=(G.dailyMode&&G.daily===utcDateStr())?'daily':'global';submitBest();});
document.getElementById('crashPhoto').addEventListener('click',e=>{e.stopPropagation();capturePhoto();});
document.getElementById('crashGarage').addEventListener('click',e=>{e.stopPropagation();setPanel('garage');});
document.getElementById('crashSettings').addEventListener('click',e=>{e.stopPropagation();setPanel('settings');});
document.getElementById('crashScores').addEventListener('click',e=>{e.stopPropagation();SCORES_TAB='global';setPanel('scores');refreshLeaderboard().then(()=>{if(PANEL==='scores')renderPanel('scores');});});
document.getElementById('crashMenu').addEventListener('click',e=>{e.stopPropagation();toMenu();});
document.getElementById('crashNormal').addEventListener('click',e=>{e.stopPropagation();startGame({daily:false});});
document.getElementById('btnPhoto').addEventListener('click',e=>{e.stopPropagation();capturePhoto();});

