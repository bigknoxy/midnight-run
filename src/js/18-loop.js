/* ============================================================
   RESIZE / LOOP
   ============================================================ */
let ctxLost=false;
function showFatal(msg,detail){
  const b=document.getElementById('boot');
  b.classList.remove('hidden');
  b.textContent='';
  const wrap=document.createElement('div');
  wrap.style.cssText='text-align:center;padding:24px;max-width:520px;line-height:1.8';
  const head=document.createElement('div');
  head.style.cssText='color:#ff6a7d;letter-spacing:.28em;font-size:12px;margin-bottom:14px';
  head.textContent=String(msg);
  const body=document.createElement('div');
  body.style.cssText='color:rgba(190,215,255,.6);letter-spacing:.05em;font-size:11px;text-transform:none';
  body.textContent=String(detail);
  const reload=document.createElement('button');
  reload.type='button';reload.id='fatalReload';reload.textContent='RELOAD';
  reload.style.cssText='margin-top:18px;padding:10px 18px;border:1px solid rgba(95,240,255,.6);'+
    'background:rgba(95,240,255,.14);color:#eafcff;font:inherit;font-size:12px;letter-spacing:.24em;cursor:pointer';
  reload.addEventListener('click',()=>location.reload());
  wrap.appendChild(head);wrap.appendChild(body);wrap.appendChild(reload);
  b.appendChild(wrap);
}
if(gl){
  canvas.addEventListener('webglcontextlost',e=>{
    e.preventDefault();
    ctxLost=true;G.paused=true;clearInputs();audioSuspend();
    showFatal('GRAPHICS CONTEXT LOST','The GPU dropped the WebGL context. Reload to continue.');
  },false);
  canvas.addEventListener('webglcontextrestored',()=>{location.reload();},false);
}
const MAX_RES_SCALE=IS_TOUCH?0.85:1.0;
let resScale=MAX_RES_SCALE;
let pauseDirty=true,renderCalls=0;
function tuneQuality(fps,nowMs){
  if(nowMs-(G.qualAt||0)<3000)return false;
  if(fps<34&&resScale>0.5){resScale=Math.max(0.5,resScale*0.85);resize();G.qualAt=nowMs;return true;}
  if(fps>58&&resScale<MAX_RES_SCALE){resScale=Math.min(MAX_RES_SCALE,resScale*1.08);resize();G.qualAt=nowMs;return true;}
  return false;
}
function resize(){
  const dpr=Math.min(window.devicePixelRatio||1,MAX_DPR)*resScale;
  const w=Math.max(2,Math.floor(window.innerWidth*dpr));
  const h=Math.max(2,Math.floor(window.innerHeight*dpr));
  if(canvas.width===w&&canvas.height===h)return;
  canvas.width=w;canvas.height=h;
  allocFBOs(w,h);
  pauseDirty=true;
}
window.addEventListener('resize',resize);
resize();

let lastT=performance.now();
function frame(dt){
  if(ctxLost||document.hidden)return;
  pollGamepadPause();
  if(G.state==='play'&&G.paused){
    if(!pauseDirty)return;                 // one frame on pause/resize, then no redraw while paused
    pauseDirty=false;
    updateCamera(dt);render(dt);updateHUD(dt);
    return;
  }
  update(dt);
  render(dt);
  updateHUD(dt);
}
function loop(){
  if(ctxLost)return;
  window.__frames++;
  if(window.__stallBanner){window.__stallBanner.remove();window.__stallBanner=null;}
  const now=performance.now();
  const dtRaw=(now-lastT)/1000;lastT=now;
  const dt=clamp(dtRaw,0,0.05);
  try{
    frame(dt);
  }catch(err){
    showFatal('RENDER ERROR',String((err&&err.message)||err));
    return;
  }
  if(dtRaw<0.5){G.frames++;G.fpsT+=dtRaw;}
  if(G.fpsT>0.5){
    G.fps=G.frames/G.fpsT;G.frames=0;G.fpsT=0;
    // adaptive resolution only while actively driving; cooldown/hysteresis prevents thrash
    if(G.state==='play'&&!G.paused)tuneQuality(G.fps,now);
  }
  if(DEBUG&&dbgEl){
    let ri='?';
    try{const e=gl.getExtension('WEBGL_debug_renderer_info');
      if(e)ri=String(gl.getParameter(e.UNMASKED_RENDERER_WEBGL)).slice(0,42);}catch(e){}
    dbgEl.style.display='block';
    dbgEl.textContent='fps '+G.fps.toFixed(0)+'  frames '+window.__frames+
      '\nbuf '+canvas.width+'x'+canvas.height+'  css '+window.innerWidth+'x'+window.innerHeight+
      '\nfbo '+(postEnabled?'ok':'off')+'  glerr '+gl.getError()+
      '\n'+ri;
  }
  requestAnimationFrame(loop);
}
if(GL_OK)requestAnimationFrame(loop);          // start the render loop
window.__ready=true;          // explicit readiness flag (const bindings are not on window)
if(GL_OK)document.getElementById('boot').classList.add('hidden');
document.getElementById('best').textContent='PERSONAL BEST — '+SAVE.best.dist+' M · '+SAVE.best.score+' PTS';
applyCity();rebuildCarMesh();document.body.classList.toggle('lefty',!!SAVE.leftHanded);applyAudioSettings();
refreshLeaderboard().then(()=>{if(SAVE.pendingSubs&&SAVE.pendingSubs.length)flushPendingSubs();});
/* watchdog: if the render loop never starts, say so instead of showing a black screen */
setTimeout(()=>{
  if(GL_OK&&window.__frames<1&&document.visibilityState==='visible'){
    const d=document.createElement('div');
    d.style.cssText='position:absolute;left:0;right:0;bottom:12%;z-index:9;text-align:center;color:#ffb08a;'+
      'font-size:11px;letter-spacing:.2em;line-height:2;pointer-events:none';
    d.innerHTML='GRAPHICS STALLED<br><span style="color:rgba(190,215,255,.55);letter-spacing:.05em">'+
      'Try reloading, or enable hardware acceleration in your browser settings.</span>';
    document.getElementById('ui').appendChild(d);
    window.__stallBanner=d;
  }
},4000);
/* ------------------------------------------------------------------
   Test hooks (used by the automated visual/behaviour checks; they are
   inert during normal play and cost nothing at runtime).
   ------------------------------------------------------------------ */
window.__start=startGame;
window.__capturePhoto=capturePhotoData;
window.__renderCalls=()=>renderCalls;
window.__exportSave=exportSave;
window.__importSave=importSave;
window.__key=function(code,down){keys[code]=!!down;};
window.__shotQueue=[];
window.__photo=function(ang,dist,height,fov){
  const c=G.car;carWorld(c);
  const a=ang===undefined?0.9:ang, d=dist||7.5, h=height||2.2;
  cam.x=c.wx+Math.sin(c.yaw+a)*d; cam.y=c.wy+h; cam.z=c.wz+Math.cos(c.yaw+a)*d;
  cam.lx=c.wx; cam.ly=c.wy+0.55; cam.lz=c.wz;
  cam.fov=fov||0.85; cam.init=true;
  render(1/60);
};
window.__png=function(){render(1/60);return canvas.toDataURL('image/png');};
window.__grabFbo=function(fbo){
  const w=fbo.w,h=fbo.h;
  const buf=new Uint8Array(w*h*4);
  gl.bindFramebuffer(gl.FRAMEBUFFER,fbo.fbo);
  gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,buf);
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  const cv=document.createElement('canvas');cv.width=w;cv.height=h;
  const ctx=cv.getContext('2d');
  const img=ctx.createImageData(w,h);
  for(let y=0;y<h;y++){
    const src=(h-1-y)*w*4, dst=y*w*4;
    for(let x=0;x<w*4;x++) img.data[dst+x]=buf[src+x];
  }
  ctx.putImageData(img,0,0);
  return cv.toDataURL('image/png');
};
window.__proj=function(x,y,z){
  const px=mVP[0]*x+mVP[4]*y+mVP[8]*z+mVP[12];
  const py=mVP[1]*x+mVP[5]*y+mVP[9]*z+mVP[13];
  const w=mVP[3]*x+mVP[7]*y+mVP[11]*z+mVP[15];
  return {sx:Math.round((px/w*0.5+0.5)*canvas.width),sy:Math.round((1-(py/w*0.5+0.5))*canvas.height),w:+w.toFixed(2)};
};
window.__projMesh=function(mesh,step){
  const out=[];
  for(let i=0;i<mesh.nv;i+= (step||1)){
    const o=i*12;
    const p=window.__proj(mesh.v[o],mesh.v[o+1],mesh.v[o+2]);
    out.push({i:i,xyz:[+mesh.v[o].toFixed(1),+mesh.v[o+1].toFixed(1),+mesh.v[o+2].toFixed(1)],sx:p.sx,sy:p.sy,w:p.w});
  }
  return out;
};
window.__nrm=function(on){OPT_NO_ANALYTIC=on?0:1;render(1/60);return canvas.toDataURL('image/png');};
window.__pud=function(on){OPT_NO_PUD=on?0:1;render(1/60);return canvas.toDataURL('image/png');};
window.__snap=function(x,y){
  render(1/60);
  const p=new Uint8Array(4);
  gl.readPixels(x||400,y||225,1,1,gl.RGBA,gl.UNSIGNED_BYTE,p);
  return Array.from(p);
};
window.__step=function(n,dt){
  dt=dt||1/60;
  for(let i=0;i<n;i++){
    if(G.state==='play'&&G.paused)updateCamera(dt);
    else update(dt);
    render(dt);
    updateHUD(dt);
  }
  return {state:G.state,dist:Math.round(G.dist),speed:+G.car.speed.toFixed(2),fps:G.fps};
};
window.__G=G;
