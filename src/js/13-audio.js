/* ---------- audio (Web Audio synthesis) ---------- */
const audio={ctx:null,master:null,ready:false,muted:false};
function initAudio(){
  if(audio.ready)return;
  const AC=window.AudioContext||window.webkitAudioContext;
  if(!AC)return;
  let ctx;
  try{ctx=new AC();}catch(e){return;}
  audio.ctx=ctx;
  const master=ctx.createGain();master.connect(ctx.destination);
  audio.master=master;
  const musicG=ctx.createGain();musicG.connect(master);
  const musicF=ctx.createBiquadFilter();musicF.type='lowpass';musicF.frequency.value=900;musicF.Q.value=0.8;
  musicF.connect(musicG);
  audio.musicGain=musicG;audio.musicFilter=musicF;audio.intensity=0.2;
  applyAudioSettings();

  // ---- noise source shared ----
  const len=ctx.sampleRate*2;
  const buf=ctx.createBuffer(1,len,ctx.sampleRate);
  const d=buf.getChannelData(0);
  for(let i=0;i<len;i++)d[i]=Math.random()*2-1;
  audio.noiseBuf=buf;

  // ---- engine ----
  const eng=ctx.createGain();eng.gain.value=0.0;
  const engFilter=ctx.createBiquadFilter();engFilter.type='lowpass';engFilter.frequency.value=900;engFilter.Q.value=3;
  eng.connect(engFilter);engFilter.connect(master);
  const o1=ctx.createOscillator();o1.type='sawtooth';o1.frequency.value=60;
  const o2=ctx.createOscillator();o2.type='square';o2.frequency.value=30;
  const o3=ctx.createOscillator();o3.type='sawtooth';o3.frequency.value=180;
  const g1=ctx.createGain();g1.gain.value=0.5;
  const g2=ctx.createGain();g2.gain.value=0.35;
  const g3=ctx.createGain();g3.gain.value=0.12;
  o1.connect(g1);g1.connect(eng);o2.connect(g2);g2.connect(eng);o3.connect(g3);g3.connect(eng);
  o1.start();o2.start();o3.start();
  audio.o1=o1;audio.o2=o2;audio.o3=o3;audio.engGain=eng;audio.engFilter=engFilter;

  // ---- tyre / wind noise ----
  const nsrc=ctx.createBufferSource();nsrc.buffer=buf;nsrc.loop=true;
  const tyreF=ctx.createBiquadFilter();tyreF.type='bandpass';tyreF.frequency.value=1500;tyreF.Q.value=7;
  const tyreG=ctx.createGain();tyreG.gain.value=0;
  nsrc.connect(tyreF);tyreF.connect(tyreG);tyreG.connect(master);nsrc.start();
  audio.tyreF=tyreF;audio.tyreG=tyreG;

  const wsrc=ctx.createBufferSource();wsrc.buffer=buf;wsrc.loop=true;
  const windF=ctx.createBiquadFilter();windF.type='highpass';windF.frequency.value=900;
  const windG=ctx.createGain();windG.gain.value=0;
  wsrc.connect(windF);windF.connect(windG);windG.connect(master);wsrc.start();
  audio.windG=windG;

  // ---- ambient pad ----
  const padG=ctx.createGain();padG.gain.value=0.0;
  const padF=ctx.createBiquadFilter();padF.type='lowpass';padF.frequency.value=420;padF.Q.value=2;
  padF.connect(padG);padG.connect(musicG);
  const padOsc=[];
  [55,55.4,82.5,110.2].forEach((f,i)=>{
    const o=ctx.createOscillator();o.type=i%2?'sawtooth':'sine';o.frequency.value=f;
    const g=ctx.createGain();g.gain.value=0.22;
    o.connect(g);g.connect(padF);o.start();padOsc.push(o);
  });
  const lfo=ctx.createOscillator();lfo.type='sine';lfo.frequency.value=0.06;
  const lfoG=ctx.createGain();lfoG.gain.value=220;
  lfo.connect(lfoG);lfoG.connect(padF.frequency);lfo.start();
  audio.padG=padG;audio.padOsc=padOsc;

  // ---- delay bus for music ----
  const delay=ctx.createDelay(1.0);delay.delayTime.value=0.28;
  const fb=ctx.createGain();fb.gain.value=0.34;
  const dlyF=ctx.createBiquadFilter();dlyF.type='lowpass';dlyF.frequency.value=2200;
  delay.connect(dlyF);dlyF.connect(fb);fb.connect(delay);
  const dlyOut=ctx.createGain();dlyOut.gain.value=0.5;
  delay.connect(dlyOut);dlyOut.connect(musicF);
  audio.delay=delay;audio.dlyOut=dlyOut;

  audio.ready=true;
  audio.nextNote=ctx.currentTime+0.1;
  audio.step=0;
}
function applyAudioSettings(){
  G.muted=!!SAVE.muted;
  if(audio.master)audio.master.gain.value=SAVE.muted?0:clamp(SAVE.volume,0,1);
  if(audio.musicGain)audio.musicGain.gain.value=clamp(SAVE.musicVolume,0,1);
}
function blip(freq,dur,type,vol,slideTo){
  if(!audio.ready)return;
  const ctx=audio.ctx,t=ctx.currentTime;
  const o=ctx.createOscillator();o.type=type||'square';o.frequency.setValueAtTime(freq,t);
  if(slideTo)o.frequency.exponentialRampToValueAtTime(Math.max(20,slideTo),t+dur);
  const g=ctx.createGain();
  g.gain.setValueAtTime(0,t);
  g.gain.linearRampToValueAtTime(vol,t+0.008);
  g.gain.exponentialRampToValueAtTime(0.0001,t+dur);
  o.connect(g);g.connect(audio.master);
  if(type==='synth')g.connect(audio.delay);
  o.start(t);o.stop(t+dur+0.05);
}
function noiseBurst(dur,freq,q,vol,sweepTo){
  if(!audio.ready)return;
  const ctx=audio.ctx,t=ctx.currentTime;
  const s=ctx.createBufferSource();s.buffer=audio.noiseBuf;s.loop=true;
  const f=ctx.createBiquadFilter();f.type='bandpass';f.frequency.setValueAtTime(freq,t);f.Q.value=q||1.2;
  if(sweepTo)f.frequency.exponentialRampToValueAtTime(Math.max(40,sweepTo),t+dur);
  const g=ctx.createGain();
  g.gain.setValueAtTime(vol,t);
  g.gain.exponentialRampToValueAtTime(0.0001,t+dur);
  s.connect(f);f.connect(g);g.connect(audio.master);
  s.start(t);s.stop(t+dur+0.05);
}
audio.boostStart=function(){
  if(!audio.ready)return;
  noiseBurst(0.9,400,1.0,0.22,5200);
  blip(180,0.5,'sawtooth',0.10,760);
};
audio.gearShift=function(up){
  if(!audio.ready)return;
  noiseBurst(0.10,up?1500:900,3,0.10);
  blip(up?220:160,0.08,'square',0.06);
};
audio.impact=function(){
  if(!audio.ready)return;
  noiseBurst(0.55,1800,0.7,0.55,90);
  blip(120,0.5,'sawtooth',0.28,34);
  blip(70,0.7,'sine',0.22,28);
};
audio.nearMiss=function(){
  if(!audio.ready)return;
  noiseBurst(0.45,900,2.2,0.16,3400);
};
audio.scrape=function(){
  if(!audio.ready)return;
  noiseBurst(0.22,2600,4,0.09);
};
/* lightweight synthwave music scheduler */
function musicTick(){
  if(!audio.ready||!G.musicOn)return;
  if(SAVE.muted||SAVE.volume<=0.001||SAVE.musicVolume<=0.001)return;
  const ctx=audio.ctx;
  if(audio.nextNote<ctx.currentTime)audio.nextNote=ctx.currentTime;   // never burst after a pause
  const bpm=112, spb=60/bpm/2;
  while(audio.nextNote<ctx.currentTime+0.25){
    const t=audio.nextNote, s=audio.step%16;
    const roots=[55,55,65.4,49];
    const bar=Math.floor(audio.step/16)%4;
    const root=roots[bar];
    // bass
    if(s%2===0){
      const o=ctx.createOscillator();o.type='sawtooth';o.frequency.setValueAtTime(root/2,t);
      const f=ctx.createBiquadFilter();f.type='lowpass';f.frequency.setValueAtTime(300,t);f.frequency.exponentialRampToValueAtTime(90,t+spb*1.8);
      const g=ctx.createGain();g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(0.16,t+0.02);
      g.gain.exponentialRampToValueAtTime(0.001,t+spb*1.7);
      o.connect(f);f.connect(g);g.connect(audio.musicFilter||audio.musicGain||audio.master);o.start(t);o.stop(t+spb*2);
    }
    // arp
    if(s%2===1){
      const scale=[0,3,7,10,12,7,3,10];
      const n=root*4*Math.pow(2,scale[(audio.step>>1)%8]/12);
      const o=ctx.createOscillator();o.type='square';o.frequency.value=n;
      const g=ctx.createGain();g.gain.setValueAtTime(0,t);g.gain.linearRampToValueAtTime(0.045,t+0.01);
      g.gain.exponentialRampToValueAtTime(0.001,t+spb*0.9);
      o.connect(g);g.connect(audio.musicFilter||audio.musicGain||audio.master);g.connect(audio.delay);
      o.start(t);o.stop(t+spb);
    }
    // hat (extra offbeat layer once the music intensity rises)
    if(s%4===2||((audio.intensity||0)>0.55&&s%8===6)){
      const sN=ctx.createBufferSource();sN.buffer=audio.noiseBuf;sN.loop=true;
      const f=ctx.createBiquadFilter();f.type='highpass';f.frequency.value=7000;
      const g=ctx.createGain();g.gain.setValueAtTime(0.05,t);g.gain.exponentialRampToValueAtTime(0.001,t+0.05);
      sN.connect(f);f.connect(g);g.connect(audio.musicFilter||audio.musicGain||audio.master);sN.start(t);sN.stop(t+0.08);
    }
    audio.nextNote+=spb;audio.step++;
  }
}

/* ---------- engine audio update ---------- */
const gearBounds=[0,13,25,38,52,66,79];
let gearIdx=0;
function currentEngine(){return activeSkin().engine||{pitch:1,wave:'sawtooth'};}
function updateAudio(dt){
  if(!audio.ready)return;
  const c=G.car;
  const sp=c.speed;
  const prof=currentEngine();
  if(audio.o1&&audio.o1.type!==prof.wave)audio.o1.type=prof.wave;
  const lo=gearBounds[gearIdx],hi=gearBounds[Math.min(gearIdx+1,gearBounds.length-1)];
  let rpm=clamp((sp-lo)/Math.max(1,hi-lo),0,1);
  rpm=0.18+rpm*0.82;
  const t=audio.ctx.currentTime;
  const f=(42+rpm*150+(c.boosting?22:0))*prof.pitch;
  const targetI=G.state==='play'?clamp(0.10+sp/MAXS*0.55+(c.boosting?0.25:0)+Math.min(0.2,G.combo*0.04),0,1):0.15;
  const curI=audio.intensity===undefined?0.2:audio.intensity;
  audio.intensity=curI+(targetI-curI)*Math.min(1,dt*2.5);
  if(audio.musicFilter)audio.musicFilter.frequency.setTargetAtTime(500+audio.intensity*2800,t,0.15);
  audio.o1.frequency.setTargetAtTime(f,t,0.05);
  audio.o2.frequency.setTargetAtTime(f*0.5,t,0.05);
  audio.o3.frequency.setTargetAtTime(f*3.01,t,0.05);
  audio.engFilter.frequency.setTargetAtTime(500+rpm*2600+(c.boosting?1400:0),t,0.08);
  const vol=G.state==='crash'?0:(G.state==='menu'?0.10:0.16);
  audio.engGain.gain.setTargetAtTime(vol*(0.5+rpm*0.7),t,0.08);
  const slip=Math.abs(c.slip);
  audio.tyreG.gain.setTargetAtTime(slip>0.045?clamp(slip*2.2,0,0.22):0.0,t,0.05);
  audio.tyreF.frequency.setTargetAtTime(1150+slip*900+sp*6,t,0.06);
  audio.windG.gain.setTargetAtTime(clamp(sp/MAXS*0.16,0,0.16),t,0.12);
  audio.padG.gain.setTargetAtTime(G.state==='crash'?0.05:0.055,t,0.4);
}
/* ============================================================
   FRAMEBUFFERS / POST
   ============================================================ */
const quadBuf=gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER,quadBuf);
gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1, 1,-1, 1,1, -1,-1, 1,1, -1,1]),gl.STATIC_DRAW);

function makeFBO(w,h,color,withDepth){
  gl.activeTexture(gl.TEXTURE0);
  const tex=gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,tex);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D,0,color,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  const fbo=gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);
  let depth=null;
  if(withDepth){
    depth=gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER,depth);
    gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,w,h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  return {fbo,tex,depth,w,h};
}
let sceneFBO=null,bloomA=null,bloomB=null,postEnabled=true;
function freeFBO(f){if(f){gl.deleteTexture(f.tex);gl.deleteFramebuffer(f.fbo);if(f.depth)gl.deleteRenderbuffer(f.depth);}}
function allocFBOs(w,h){
  [sceneFBO,bloomA,bloomB].forEach(freeFBO);
  const bw=Math.max(1,w>>1), bh=Math.max(1,h>>1);
  function complete(f){
    gl.bindFramebuffer(gl.FRAMEBUFFER,f.fbo);
    const ok=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    return ok;
  }
  function build(col){
    sceneFBO=makeFBO(w,h,col,true);
    bloomA=makeFBO(bw,bh,gl.RGBA,false);
    bloomB=makeFBO(bw,bh,gl.RGBA,false);
    return complete(sceneFBO)&&complete(bloomA)&&complete(bloomB);
  }
  let ok=false;
  ok=build(gl.RGBA);
  postEnabled=ok;
  if(!ok){sceneFBO=null;bloomA=null;bloomB=null;}
}

/* ---------- render programs ---------- */
const pSolid=program(VS_SOLID,FS_SOLID);
const pBldg=program(VS_BLDG,FS_BLDG);
const pRoad=program(VS_ROAD,FS_ROAD);
const pGlow=program(VS_GLOW,FS_GLOW);
const pSky=program(VS_QUAD,FS_SKY);
const pPost=program(VS_QUAD,FS_POST);
const pBright=program(VS_QUAD,FS_BRIGHT);
const pBlur=program(VS_QUAD,FS_BLUR);

/* ---------- scene lighting constants ---------- */
const FOG_COL=[0.040,0.052,0.105];
const AMB_SKY=[0.095,0.124,0.196];
const AMB_GND=[0.022,0.024,0.034];
const LIGHT_COL=[0.52,0.58,0.76];
const LIGHT_DIR=(function(){const v=[-0.38,0.80,0.46];const l=Math.hypot(v[0],v[1],v[2]);return[v[0]/l,v[1]/l,v[2]/l];})();
const FOG_DENSITY=0.0062;

/* ---------- camera ---------- */
const CAM_NAMES=['CAM 1 · CHASE','CAM 2 · HOOD','CAM 3 · DRIFT'];
function cycleCamera(){G.camMode=(G.camMode+1)%3;showFlash(CAM_NAMES[G.camMode]||CAM_NAMES[0]);}
const cam={x:0,y:5,z:-12,lx:0,ly:1.2,lz:0,fov:1.03,shakeX:0,shakeY:0,roll:0,init:false,
  back:8,height:2.72,lat:0,lookAhead:7.5,lookLat:0,offset:0};

/* ============================================================
   GLOW SYSTEM (additive + alpha batches)
   ============================================================ */
const gAdd={b:newBatch(12000,10),mesh:null};
const gAlpha={b:newBatch(4000,10),mesh:null};
const gStatic={b:newBatch(12000,10),mesh:null};
gAdd.mesh=makeMesh(LAYOUT_GLOW,12000);
gAlpha.mesh=makeMesh(LAYOUT_GLOW,4000);
gStatic.mesh=makeMesh(LAYOUT_GLOW,12000);
function glowVert(b,x,y,z,u,v,c0,c1,c2,intensity,shape){
  const o=b.nv*10;
  b.v[o]=x;b.v[o+1]=y;b.v[o+2]=z;b.v[o+3]=u;b.v[o+4]=v;
  b.v[o+5]=c0;b.v[o+6]=c1;b.v[o+7]=c2;b.v[o+8]=intensity;b.v[o+9]=shape;
  b.nv++;
}
const GLOW_SMOKE=[0.30,0.33,0.42], GLOW_SPARK=[1.0,0.55,0.15], GLOW_EMBER=[0.45,0.80,1.0];
function gq(target,p0,p1,p2,p3,col,intensity,shape){
  const b=target.b;
  if(b.nv+4>b.maxVerts||b.ni+6>b.i.length)return;
  const base=b.nv,c0=col[0],c1=col[1],c2=col[2],sh=shape||0;
  glowVert(b,p0[0],p0[1],p0[2],0,0,c0,c1,c2,intensity,sh);
  glowVert(b,p1[0],p1[1],p1[2],1,0,c0,c1,c2,intensity,sh);
  glowVert(b,p2[0],p2[1],p2[2],1,1,c0,c1,c2,intensity,sh);
  glowVert(b,p3[0],p3[1],p3[2],0,1,c0,c1,c2,intensity,sh);
  b.i[b.ni++]=base;b.i[b.ni++]=base+1;b.i[b.ni++]=base+2;
  b.i[b.ni++]=base;b.i[b.ni++]=base+2;b.i[b.ni++]=base+3;
}
/* ground-aligned glow: centre + right/forward basis, half-width & half-length */
/* ground glow strip that follows the road surface (no clipping -> no bands) */
function gStrip(target,z0,z1,lat,hl,col,intensity,shape,lift){
  const b=target.b,N=8,f={};
  if(b.nv+(N+1)*2>b.maxVerts||b.ni+N*6>b.i.length)return;
  const base=b.nv;
  for(let i=0;i<=N;i++){
    const z=z0+(z1-z0)*i/N;
    roadFrame(z,f);
    const cy=f.cy+(lift||0.02);
    const lx=f.cx+f.rx*(lat-hl), lz=f.cz+f.rz*(lat-hl);
    const rx2=f.cx+f.rx*(lat+hl), rz2=f.cz+f.rz*(lat+hl);
    const u=i/N;
    let o=b.nv*10;
    b.v[o]=lx;b.v[o+1]=cy;b.v[o+2]=lz;b.v[o+3]=u;b.v[o+4]=0;
    b.v[o+5]=col[0];b.v[o+6]=col[1];b.v[o+7]=col[2];b.v[o+8]=intensity;b.v[o+9]=shape;
    b.nv++;
    o=b.nv*10;
    b.v[o]=rx2;b.v[o+1]=cy;b.v[o+2]=rz2;b.v[o+3]=u;b.v[o+4]=1;
    b.v[o+5]=col[0];b.v[o+6]=col[1];b.v[o+7]=col[2];b.v[o+8]=intensity;b.v[o+9]=shape;
    b.nv++;
  }
  for(let i=0;i<N;i++){
    const a=base+i*2,c=base+(i+1)*2;
    b.i[b.ni++]=a;b.i[b.ni++]=a+1;b.i[b.ni++]=c+1;
    b.i[b.ni++]=a;b.i[b.ni++]=c+1;b.i[b.ni++]=c;
  }
}
/* camera-facing glow quad */
function gBill(target,cx,cy,cz,size,col,intensity,shape){
  const dx=cam.x-cx,dy=cam.y-cy,dz=cam.z-cz;
  const dl=Math.hypot(dx,dy,dz)||1;
  const vx=dx/dl,vy=dy/dl,vz=dz/dl;
  // right = normalize(cross(up, v))
  let rx=vy*0-vz*1, ry=0, rz=vx*1-vy*0;   // cross((0,1,0),v)
  let rl=Math.hypot(rx,ry,rz);
  if(rl<1e-4){rx=1;ry=0;rz=0;rl=1;}
  rx/=rl;ry/=rl;rz/=rl;
  // up' = cross(v, right)
  const ux=vy*rz-vz*ry, uy=vz*rx-vx*rz, uz=vx*ry-vy*rx;
  const s=size;
  const ax=rx*s,ay=ry*s,az=rz*s;
  const bx=ux*s,by=uy*s,bz=uz*s;
  const b=target.b;
  if(b.nv+4>b.maxVerts||b.ni+6>b.i.length)return;
  const base=b.nv,c0=col[0],c1=col[1],c2=col[2],sh=shape||0;
  glowVert(b,cx-ax-bx,cy-ay-by,cz-az-bz,0,0,c0,c1,c2,intensity,sh);
  glowVert(b,cx+ax-bx,cy+ay-by,cz+az-bz,1,0,c0,c1,c2,intensity,sh);
  glowVert(b,cx+ax+bx,cy+ay+by,cz+az+bz,1,1,c0,c1,c2,intensity,sh);
  glowVert(b,cx-ax+bx,cy-ay+by,cz-az+bz,0,1,c0,c1,c2,intensity,sh);
  b.i[b.ni++]=base;b.i[b.ni++]=base+1;b.i[b.ni++]=base+2;
  b.i[b.ni++]=base;b.i[b.ni++]=base+2;b.i[b.ni++]=base+3;
}

/* Static road-following glow strips (street-light pools, sign reflections,
   tunnel floor wash) only change when the world chunk or city changes, so
   bake them once instead of re-running ~1,400 roadFrame calls every frame. */
function buildStaticGlows(){
  batchReset(gStatic.b);
  const f={};
  const lampColour=activeCity().lamp;
  for(const L of world.lights){
    const z=L.z;
    roadFrame(z,f);
    const lat=L.side*8.3;
    // broad pool of light on the wet asphalt
    gStrip(gStatic,z-14,z+14,lat,6.2,lampColour,0.34,0,0.03);
    // hot core right beneath the lamp
    gStrip(gStatic,z-4,z+4,lat,2.6,[1.0,0.82,0.48],0.42,0,0.04);
    // long smeared reflection running down the road
    gStrip(gStatic,z-17,z+17,lat,1.25,[1.0,0.78,0.42],0.30,0,0.05);
  }
  for(const T of world.tunnels){
    for(let z=T.z0+3;z<T.z1;z+=6){
      gStrip(gStatic,z-3.6,z+3.6,0,4.2,[0.85,0.88,1.0],0.26,0,0.02);
    }
  }
  for(const s of world.signs){
    if(s.kind==='beacon')continue;
    const lz=s.z;
    const side=s.side||1;
    gStrip(gStatic,lz-11,lz+11,side*Math.min(GROUND_W*0.32,ROAD_HW*0.80),3.0,s.col,0.20,0,0.04);
  }
  batchToMesh(gStatic.b,gStatic.mesh);
}

/* ============================================================
   BUILD GLOW BATCHES FOR THE FRAME
   ============================================================ */
function buildGlows(){
  batchReset(gAdd.b);batchReset(gAlpha.b);
  const f={};
  // --- street-light halos (ground pools are in gStatic) ---
  for(const L of world.lights){
    const z=L.z;
    if(z<G.car.z-40||z>G.car.z+420)continue;
    roadFrame(z,f);
    const px=f.cx+f.rx*L.side*8.3, pz=f.cz+f.rz*L.side*8.3;
    // lamp halo
    gBill(gAdd,px,f.cy+8.7,pz,1.7,[1.0,0.80,0.48],1.0,0);
  }
  // --- tunnel ceiling light halos ---
  for(const T of world.tunnels){
    for(let z=T.z0+3;z<T.z1;z+=6){
      if(z<G.car.z-30||z>G.car.z+320)continue;
      roadFrame(z,f);
      gBill(gAdd,f.cx,f.cy+7.4,f.cz,1.5,[0.95,0.93,0.85],0.7,0);
    }
  }
  // --- neon signage halos (reflections are in gStatic) ---
  for(const s of world.signs){
    if(s.z<G.car.z-40||s.z>G.car.z+340)continue;
    if(s.kind==='beacon'){
      gBill(gAdd,s.x,s.y,s.z,1.2,s.col,0.9,0);
    }else{
      const sz=clamp(Math.max(s.sy,s.sz)*0.40,1.0,3.6);
      gBill(gAdd,s.x,s.y,s.z,sz,s.col,0.50,1);
    }
  }
  // --- traffic vehicles ---
  for(const t of G.traffic){
    const dz=t.z-G.car.z;
    if(dz<-25||dz>420)continue;
    roadFrame(t.z,f);
    const px=f.cx+f.rx*t.lat, pz=f.cz+f.rz*t.lat, py=f.cy;
    gBill(gAdd,px+f.tx*(-2.25),py+0.8,pz+f.tz*(-2.25),0.36,[1.0,0.08,0.12],1.1,0);
    gBill(gAdd,px-f.rx*0.62+f.tx*2.25,py+0.7,pz-f.rz*0.62+f.tz*2.25,0.30,[1.0,0.90,0.72],0.7,0);
    gStrip(gAdd,t.z+3.5,t.z+10.5,t.lat,2.4,[1.0,0.85,0.55],0.13,0,0.02);
  }
  // --- player car ---
  const c=G.car;
  carWorld(c);
  const fx=Math.sin(c.yaw), fz=Math.cos(c.yaw);
  const rx=-Math.cos(c.yaw), rz=Math.sin(c.yaw);   // car-local right (same convention as road)
  // taillights
  gBill(gAdd,c.wx-fx*2.15,c.wy+0.78,c.wz-fz*2.15,0.40,[1.0,0.06,0.10],1.5,0);
  gBill(gAdd,c.wx-fx*2.15-rx*0.75,c.wy+0.74,c.wz-fz*2.15-rz*0.75,0.30,[1.0,0.06,0.10],1.2,0);
  gBill(gAdd,c.wx-fx*2.15+rx*0.75,c.wy+0.74,c.wz-fz*2.15+rz*0.75,0.30,[1.0,0.06,0.10],1.2,0);
  // underglow (rides with the car, follows the road surface)
  gStrip(gAdd,c.z-2.3,c.z+2.3,c.lat,1.1,[1.0,0.10,0.22],0.30,0,0.03);
  // headlight pool thrown down the road
  gStrip(gAdd,c.z+1,c.z+17,c.lat,2.6,[1.0,0.88,0.62],0.22,0,0.03);
  gBill(gAdd,c.wx+fx*6.5,c.wy+0.9,c.wz+fz*6.5,2.4,[1.0,0.90,0.68],0.16,0);
  // nitrous flames
  if(c.boosting&&G.state==='play'&&!G.paused){
    for(let s=-1;s<=1;s+=2){
      const ex=c.wx-fx*2.3+rx*0.42*s, ez=c.wz-fz*2.3+rz*0.42*s;
      gBill(gAdd,ex,c.wy+0.38,ez,1.1,[0.55,0.85,1.0],1.5,0);
      gBill(gAdd,ex-fx*0.5,c.wy+0.38,ez-fz*0.5,0.6,[1.0,1.0,1.0],1.8,0);
    }
  }
  // --- boost strips (consumed strips stop glowing) ---
  for(const B of world.boosts){
    if(B.hit||B.z<G.car.z-30||B.z>G.car.z+300)continue;
    const pulse=0.42+0.16*Math.sin(G.time*9+B.z*0.7);
    gStrip(gAdd,B.z-2.2,B.z+2.2,B.lat,1.6,[0.18,0.92,1.0],pulse,0,0.05);
    gStrip(gAdd,B.z-1.2,B.z+1.2,B.lat,0.62,[1.0,0.35,0.88],pulse+0.18,0,0.06);
  }
  // --- particles ---
  for(const p of G.particles){
    if(p.type==='smoke'){
      const a=clamp(p.life/p.max,0,1)*0.30;
      gBill(gAlpha,p.x,p.y,p.z,p.size,GLOW_SMOKE,a,0);
    }else if(p.type==='spark'){
      gBill(gAdd,p.x,p.y,p.z,p.size,GLOW_SPARK,clamp(p.life/p.max,0,1)*1.6,0);
    }else{
      gBill(gAdd,p.x,p.y,p.z,p.size,GLOW_EMBER,clamp(p.life/p.max,0,1)*1.3,0);
    }
  }
  batchToMesh(gAdd.b,gAdd.mesh);
  batchToMesh(gAlpha.b,gAlpha.mesh);
}

/* ============================================================
   CAMERA
   ============================================================ */
function updateCamera(dt){
  const c=G.car;carWorld(c);
  const sf=clamp(c.speed/MAXS,0,1);
  let backT=7.9+sf*2.8, heightT=2.72+sf*0.70, latT=c.lat*0.72;
  let lookAheadT=7.5, lookLatT=c.lat*0.5, offsetT=0;
  if(G.camMode===1){backT=0.2;heightT=1.18;latT=0;lookAheadT=14;lookLatT=0;}
  else if(G.camMode===2){
    backT=14.5+sf*4.5;heightT=5.4+sf*1.6;
    offsetT=clamp(c.latVel*0.22,-2.6,2.6);
  }
  const k=1-Math.exp(-dt*(G.camMode===1?16:7.5));
  if(!cam.init){
    cam.back=backT;cam.height=heightT;cam.lat=latT;cam.lookAhead=lookAheadT;
    cam.lookLat=lookLatT;cam.offset=offsetT;cam.init=true;
  }
  cam.back+=(backT-cam.back)*k;
  cam.height+=(heightT-cam.height)*k;
  cam.lat+=(latT-cam.lat)*k;
  const kl=1-Math.exp(-dt*6);
  cam.lookAhead+=(lookAheadT-cam.lookAhead)*kl;
  cam.lookLat+=(lookLatT-cam.lookLat)*kl;
  cam.offset+=(offsetT-cam.offset)*(1-Math.exp(-dt*4.5));
  // world position is derived from the current road frame: no world-space z lag
  const f=roadFrame(c.z-cam.back,frameB);
  let px=f.cx+f.rx*(cam.lat+cam.offset), py=f.cy+cam.height, pz=f.cz+f.rz*(cam.lat+cam.offset);
  if(G.camMode===1){px=c.wx+c.fx*0.35;py=c.wy+1.18;pz=c.wz+c.fz*0.35;}
  cam.x=px;cam.y=py;cam.z=pz;
  // shake
  G.shake=Math.max(0,G.shake-dt*2.4);
  const sh=(0.035*sf+G.shake*0.9)*(G.paused?0:1)*(SAVE.reduceMotion?0:1);
  cam.shakeX=(Math.random()-0.5)*sh;
  cam.shakeY=(Math.random()-0.5)*sh*0.7;
  // look target: directly ahead on the road at the smoothed look-ahead distance
  const lf=roadFrame(c.z+cam.lookAhead,frameA);
  cam.lx=lf.cx+lf.rx*cam.lookLat;
  cam.ly=lf.cy+1.5;
  cam.lz=lf.cz+lf.rz*cam.lookLat;
  // fov: vertical FOV is widened on tall/portrait screens so the horizontal
  // field stays usable (otherwise a phone sees nothing but road)
  const aspect=Math.max(0.35,(window.innerWidth||1)/(window.innerHeight||1));
  const REF_TAN=Math.tan(0.48);
  let tanV=clamp(Math.max(REF_TAN,0.52/aspect),REF_TAN,0.78);
  tanV*=1+sf*0.15+(SAVE.reduceMotion?0:((c.boosting?0.13:0)+G.boostFlash*0.05));
  const targetFov=2*Math.atan(tanV);
  cam.fov+=(targetFov-cam.fov)*(1-Math.exp(-dt*4.5));
  cam.roll+=((SAVE.reduceMotion?0:-c.latVel*0.009)-cam.roll)*(1-Math.exp(-dt*4.5));
}

