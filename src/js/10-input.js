/* ---------- input ---------- */
const keys=Object.create(null);
const touchKeys=Object.create(null);
const ptrMap=new Map();
function dismissTutorial(){
  const tut=document.getElementById('tutorial');
  if(tut)tut.classList.remove('on');
  if(!SAVE.touchTutorial){SAVE.touchTutorial=true;persist();}
  if(G.state==='play'&&G.paused&&!PANEL)setPaused(false);
}
function maybeShowTutorial(){
  if(!IS_TOUCH||SAVE.touchTutorial)return false;
  const tut=document.getElementById('tutorial');
  const txt=document.getElementById('tutText');
  if(txt)txt.textContent=SAVE.leftHanded
    ?'Use the right pads to steer and the left pads for throttle, brake and NITRO.'
    :'Use the left pads to steer and the right pads for throttle, brake and NITRO.';
  if(tut)tut.classList.add('on');
  return true;
}
document.getElementById('tutOk').addEventListener('click',e=>{e.stopPropagation();dismissTutorial();});
document.getElementById('tutorial').addEventListener('click',dismissTutorial);
function clearInputs(){
  for(const k in keys)keys[k]=false;
  for(const k in touchKeys)touchKeys[k]=false;
  ptrMap.clear();
  const btns=document.querySelectorAll('.tbtn.act');
  for(let i=0;i<btns.length;i++)btns[i].classList.remove('act');
}
let _padPauseHeld=false;
function readGamepad(){
  try{
    if(!navigator.getGamepads)return null;
    const pads=navigator.getGamepads();
    if(!pads)return null;
    for(let i=0;i<pads.length;i++){
      const p=pads[i]; if(!p||!p.connected)continue;
      const bt=p.buttons||[], ax=p.axes||[];
      const btn=(n)=>{const v=bt[n]; if(v==null)return 0; if(typeof v==='number')return v; return v.pressed?1:(v.value||0);};
      let steer=Math.abs(ax[0]||0)<0.15?0:clamp(ax[0]||0,-1,1);
      if(btn(14)>0.5)steer=-1; else if(btn(15)>0.5)steer=1;
      let throttle=btn(7);
      if(bt[7]==null&&ax.length>5){const t=(ax[5]+1)/2; if(t>0.1)throttle=Math.max(throttle,t);}
      return {steer,throttle:clamp(throttle,0,1),brake:clamp(Math.max(btn(6),btn(4)),0,1),
              nitro:btn(0)>0.5,a:btn(0)>0.5,b:btn(1)>0.5,y:btn(3)>0.5,start:btn(9)>0.5};
    }
  }catch(e){}
  return null;
}
let _padPrev={};
function pollGamepadPause(){
  const pad=readGamepad();
  const now={start:!!(pad&&pad.start),a:!!(pad&&pad.a),b:!!(pad&&pad.b),y:!!(pad&&pad.y)};
  const edge=(k)=>now[k]&&!_padPrev[k];
  const ae=document.activeElement;
  const typing=!!(ae&&(ae.tagName==='INPUT'||ae.tagName==='TEXTAREA'||ae.isContentEditable));
  if(!typing){
    if(edge('start')){
      if(PANEL){setPanel(null);setPaused(false);}
      else if(G.state==='play'){ if(G.paused)setPaused(false); else {setPaused(true);setPanel('pause');} }
      else if(G.state==='menu')startGame({daily:false});
      else if(G.state==='crash')startGame({daily:!!G.dailyMode});
    }
    if(edge('a')){
      if(G.state==='menu')startGame({daily:false});
      else if(G.state==='crash')startGame({daily:!!G.dailyMode});
    }
    if(edge('y')&&G.state==='play'&&!PANEL)cycleCamera();
    if(edge('b')){
      if(PANEL){setPanel(null);setPaused(false);}
      else if(G.state==='crash')toMenu();
      else if(G.state==='play'&&!G.paused){setPaused(true);setPanel('pause');}
    }
  }
  _padPrev=now;
}
function isTyping(e){
  const t=e.target;
  return !!(t&&(t.tagName==='INPUT'||t.tagName==='TEXTAREA'||t.isContentEditable));
}
window.addEventListener('keydown',e=>{
  if(!GL_OK)return;
  if(isTyping(e)){ if(e.code==='Escape')e.target.blur(); return; }   // never hijack text entry
  if(!PANEL&&['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].indexOf(e.code)>=0)e.preventDefault();
  if(keys[e.code])return;
  keys[e.code]=true;
  if(e.code==='Enter'||e.code==='NumpadEnter'){ if((G.state==='menu'||G.state==='crash')&&!PANEL)startGame({daily:G.state==='crash'&&!!G.dailyMode}); }
  if(e.code==='KeyR'&&!PANEL){ if(G.state==='play'||G.state==='crash')startGame({daily:!!G.dailyMode}); }
  if(e.code==='KeyP'||e.code==='Escape'){
    if(PANEL){ setPanel(null); setPaused(false); }
    else if(G.state==='play'){ setPaused(true); setPanel('pause'); }
    else if(G.state==='crash'&&e.code==='Escape'){ toMenu(); }
  }
  if(e.code==='KeyC'&&!PANEL){ cycleCamera(); }
  if(e.code==='KeyF'&&!PANEL){ capturePhoto(); }
  if(e.code==='KeyM'&&!PANEL){ SAVE.muted=!SAVE.muted; persist();
    applyAudioSettings(); showFlash(SAVE.muted?'AUDIO OFF':'AUDIO ON'); }
});
window.addEventListener('keyup',e=>{keys[e.code]=false;});
window.addEventListener('blur',clearInputs);
function suspendForHidden(){
  clearInputs();
  audioSuspend();
  if(G.state==='play'&&!G.paused){ setPaused(true); if(!PANEL)setPanel('pause'); }
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){ suspendForHidden(); return; }
  if(!G.paused&&audio.ctx&&audio.ctx.state!=='running')audioResume();
});
window.addEventListener('pagehide',suspendForHidden);
window.addEventListener('beforeunload',e=>{
  if(!ctxLost&&G.state==='play'&&!G.paused){ e.preventDefault(); e.returnValue=''; return ''; }
});
/* touch controls: drive the same key map */
(function(){
  const pad=document.getElementById('touch');
  if(!pad)return;
  function setBtn(t,down){
    keys[t.dataset.k]=down;
    touchKeys[t.dataset.k]=down;
    t.classList.toggle('act',down);
  }
  function releasePointer(e){
    const t=ptrMap.get(e.pointerId);
    if(!t)return;
    ptrMap.delete(e.pointerId);
    let held=false;
    for(const b of ptrMap.values())if(b===t){held=true;break;}
    if(!held)setBtn(t,false);
  }
  pad.addEventListener('pointerdown',e=>{
    const t=e.target.closest('.tbtn');
    if(!t)return;
    e.preventDefault();
    if(ptrMap.has(e.pointerId))releasePointer({pointerId:e.pointerId});
    const tut=document.getElementById('tutorial');
    if(tut&&tut.classList.contains('on'))dismissTutorial();
    ptrMap.set(e.pointerId,t);
    setBtn(t,true);
    try{t.setPointerCapture(e.pointerId);}catch(err){}
  });
  window.addEventListener('pointerup',releasePointer);
  window.addEventListener('pointercancel',releasePointer);
  pad.addEventListener('lostpointercapture',releasePointer);
  window.addEventListener('pointermove',e=>{
    const t=ptrMap.get(e.pointerId);
    if(!t)return;
    const el=document.elementFromPoint(e.clientX,e.clientY);
    const nt=el&&el.closest?el.closest('.tbtn'):null;
    if(!nt||nt===t||!pad.contains(nt))return;
    ptrMap.delete(e.pointerId);
    let held=false;
    for(const b of ptrMap.values())if(b===t){held=true;break;}
    if(!held)setBtn(t,false);
    ptrMap.set(e.pointerId,nt);
    setBtn(nt,true);
  });
  pad.addEventListener('contextmenu',e=>e.preventDefault());
  document.addEventListener('touchmove',e=>{if(e.target.closest&&e.target.closest('#touch'))e.preventDefault();},{passive:false});
  document.addEventListener('gesturestart',e=>e.preventDefault());
})();
window.__err=null;window.__frames=0;
window.addEventListener('error',e=>{window.__err=(e.message||'')+' @'+(e.lineno||'')+':'+(e.colno||'')+' '+(e.error&&e.error.stack?e.error.stack.split('\n').slice(0,3).join(' | '):'');});
window.addEventListener('unhandledrejection',e=>{window.__err='promise: '+e.reason;});

/* ---------- road helpers ---------- */
const frameA={},frameB={};
function carWorld(c){
  const f=roadFrame(c.z,frameA);
  c.wx=f.cx+f.rx*c.lat; c.wy=f.cy+f.ry*c.lat; c.wz=f.cz+f.rz*c.lat;
  c.yaw=f.yaw; c.pitch=f.pitch;
  c.fx=f.tx;c.fy=f.ty;c.fz=f.tz;
  c.rx=f.rx;c.ry=f.ry;c.rz=f.rz;
  return c;
}

