/* ============================================================
   HUD
   ============================================================ */
const dbgEl=document.createElement('div');
dbgEl.style.cssText='position:absolute;left:8px;bottom:8px;z-index:9;font:11px/1.5 monospace;color:#8ff;background:rgba(0,0,0,.55);padding:6px 9px;border-radius:3px;white-space:pre;pointer-events:none;display:none';
if(DEBUG)document.body.appendChild(dbgEl);
const el={
  spd:document.getElementById('spdVal'),gear:document.getElementById('gear'),
  dist:document.getElementById('distVal'),score:document.getElementById('scoreVal'),
  best:document.getElementById('bestLbl'),boost:document.getElementById('boostVal'),
  boostFill:document.getElementById('boostFill'),combo:document.getElementById('combo'),
  comboSub:document.getElementById('comboSub'),flash:document.getElementById('flashMsg'),ghost:document.getElementById('ghostDelta'),
  warn:document.getElementById('warn'),tach:document.getElementById('tachArc'),
  tachBg:document.getElementById('tachBg'),ticks:document.getElementById('tachTicks')
};
function arcPath(cx,cy,r,a0,a1){
  const rad=Math.PI/180;
  const x0=cx+Math.cos(a0*rad)*r, y0=cy+Math.sin(a0*rad)*r;
  const x1=cx+Math.cos(a1*rad)*r, y1=cy+Math.sin(a1*rad)*r;
  const large=(a1-a0)>180?1:0;
  return 'M '+x0.toFixed(2)+' '+y0.toFixed(2)+' A '+r+' '+r+' 0 '+large+' 1 '+x1.toFixed(2)+' '+y1.toFixed(2);
}
el.tachBg.setAttribute('d',arcPath(100,100,80,140,400));
(function(){
  let s='';
  for(let i=0;i<=24;i++){
    const a=(140+i*(260/24))*Math.PI/180;
    const r1=i%4===0?66:72, r2=77;
    const x1=100+Math.cos(a)*r1,y1=100+Math.sin(a)*r1;
    const x2=100+Math.cos(a)*r2,y2=100+Math.sin(a)*r2;
    s+='<line x1="'+x1.toFixed(1)+'" y1="'+y1.toFixed(1)+'" x2="'+x2.toFixed(1)+'" y2="'+y2.toFixed(1)+
       '" stroke="rgba(170,205,255,'+(i%4===0?0.5:0.22)+')" stroke-width="'+(i%4===0?2:1)+'"/>';
  }
  el.ticks.innerHTML=s;
})();
let flashTimer=0;
function showFlash(txt){
  el.flash.textContent=txt;
  el.flash.style.opacity='1';
  flashTimer=1.0;
}
let lastHud={};
function updateHUD(dt){
  const c=G.car;
  const kmh=fmtSpeed(c.speed);
  if(lastHud.kmh!==kmh){el.spd.textContent=kmh;lastHud.kmh=kmh;}
  const ul=unitLabel();
  if(lastHud.ul!==ul){document.getElementById('spdUnit').textContent=ul;lastHud.ul=ul;}
  const gi=Math.max(0,gearIdx);
  if(lastHud.gear!==gi){el.gear.textContent='GEAR '+(gi+1);lastHud.gear=gi;}
  const d=Math.floor(G.dist);
  if(lastHud.d!==d){el.dist.textContent=d.toLocaleString();lastHud.d=d;}
  if(lastHud.s!==G.score){el.score.textContent=G.score.toLocaleString();lastHud.s=G.score;}
  if(lastHud.b!==SAVE.best.score){el.best.textContent='Best '+SAVE.best.score.toLocaleString()+' pts';lastHud.b=SAVE.best.score;}
  const camTxt=CAM_NAMES[G.camMode]||CAM_NAMES[0];
  if(lastHud.cam!==G.camMode){const cl=document.getElementById('camLabel');if(cl)cl.textContent=camTxt;lastHud.cam=G.camMode;}
  const bp=Math.round(c.boost);
  if(lastHud.bp!==bp){el.boost.textContent=bp+'%';el.boostFill.style.width=bp+'%';lastHud.bp=bp;}
  // tach arc driven by rpm
  const lo=gearBounds[gi],hi=gearBounds[Math.min(gi+1,gearBounds.length-1)];
  const rpm=clamp((c.speed-lo)/Math.max(1,hi-lo),0,1);
  const a0=140,a1=400;
  const rpmQ=Math.round(rpm*200);
  if(lastHud.rpm!==rpmQ){
    const a=a0+(a1-a0)*rpm;
    el.tach.setAttribute('d',arcPath(100,100,80,a0,a));
    lastHud.rpm=rpmQ;
  }
  // ghost pace delta
  if(el.ghost){
    if(G.ghostValid&&SAVE.showGhost&&G.state==='play'){
      const d=Math.round(G.ghostDelta||0);
      el.ghost.textContent='GHOST '+(d>=0?'+':'')+d+' m';
      el.ghost.style.color=d>=0?'#5ff0ff':'#ff6f9f';
      el.ghost.classList.add('on');
    }else el.ghost.classList.remove('on');
  }
  // combo
  if(G.combo>1){
    el.combo.classList.add('on');
    el.comboSub.textContent='x'+G.combo+'  CHAIN';
  }else el.combo.classList.remove('on');
  // flash messages
  if(flashTimer>0){flashTimer-=dt;if(flashTimer<=0)el.flash.style.opacity='0';}
  if(c.boost<=8&&G.state==='play'){el.warn.textContent='NITROUS DEPLETED';el.warn.style.opacity='0.9';}
  else if(c.boost<25&&G.state==='play'){el.warn.textContent='LOW NITROUS';el.warn.style.opacity='0.75';}
  else el.warn.style.opacity='0';
}

