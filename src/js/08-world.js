/* ============================================================
   WORLD  —  endless procedural highway
   ============================================================ */
const ROAD_HW=7.0;          // half width of drivable asphalt
const BARRIER=7.75;
const CHUNK=24;             // world chunk length (m)
const GROUND_W=62;          // ground half width (road sits inside this)
const LANES=[-5.25,-1.75,1.75,5.25];

function roadX(z){return RX1*Math.sin(z/RP1)+RX2*Math.sin(z/RP2)+RX3*Math.sin(z/RP3);}
function roadY(z){return RY1*Math.sin(z/RQ1)+RY2*Math.sin(z/RQ2);}
function roadDX(z){return RX1/RP1*Math.cos(z/RP1)+RX2/RP2*Math.cos(z/RP2)+RX3/RP3*Math.cos(z/RP3);}
function roadDY(z){return RY1/RQ1*Math.cos(z/RQ1)+RY2/RQ2*Math.cos(z/RQ2);}
/* road frame at z: centre, right vector, up vector */
function roadFrame(z,out){
  const x=roadX(z),y=roadY(z);
  const dx=roadDX(z),dy=roadDY(z);
  const tl=Math.hypot(dx,dy,1);
  const tx=dx/tl,ty=dy/tl,tz=1/tl;
  let rx=-tz,ry=0,rz=tx;                 // right = cross(forward,up)
  const rl=Math.hypot(rx,ry,rz);rx/=rl;rz/=rl;
  // up = cross(right,forward)
  const ux=ry*tz-rz*ty, uy=rz*tx-rx*tz, uz=rx*ty-ry*tx;
  out.cx=x;out.cy=y;out.cz=z;
  out.rx=rx;out.ry=ry;out.rz=rz;
  out.tx=tx;out.ty=ty;out.tz=tz;
  out.ux=ux;out.uy=uy;out.uz=uz;
  out.yaw=Math.atan2(tx,tz);
  out.pitch=-Math.asin(clamp(ty,-1,1));
  return out;
}
/* ---------- neon palette ---------- */
let NEON=CITIES[0].neon;
const ATMO_DAWN={fog:[0.095,0.070,0.115],sky:[0.55,0.28,0.32],sky2:[0.16,0.26,0.42]};
function updateAtmosphere(){
  const city=activeCity();
  const c=((G.dist||0)%5000)/5000;
  const p=c<0.2?smoothstep(0,0.2,c):c<0.6?1:1-smoothstep(0.6,1,c);
  G.atmoPhase=p;
  FOG_COL[0]=lerp(city.fog[0],ATMO_DAWN.fog[0],p);
  FOG_COL[1]=lerp(city.fog[1],ATMO_DAWN.fog[1],p);
  FOG_COL[2]=lerp(city.fog[2],ATMO_DAWN.fog[2],p);
}
function applyCity(){
  const c=activeCity();
  NEON=c.neon;
  FOG_COL[0]=c.fog[0];FOG_COL[1]=c.fog[1];FOG_COL[2]=c.fog[2];
  updateAtmosphere();
  const tag=document.getElementById('tagline');
  if(tag)tag.textContent=c.name+' · 03:00';
  if(typeof builtChunk!=='undefined'&&typeof buildWorld==='function'){
    const ch=Math.floor((G&&G.car?G.car.z:0)/CHUNK);
    buildWorld(ch-2,ch+26); buildProps(); buildBuildings(); buildSigns();
    builtChunk=ch;
  }
}

/* ---------- tunnel layout (deterministic) ---------- */
function tunnelInfo(c){
  const g=Math.floor(c/34);
  const h=hash1(g*7.31+1.7);
  const start=g*34+3+Math.floor(hash1(g*3.11)*7);
  const len=4+Math.floor(hash1(g*11.9)*7);
  if(c>=start&&c<start+len){
    const t=(c-start)/len;
    return {on:true,t:t,edge:Math.min(c-start,start+len-1-c)};
  }
  return {on:false,t:0,edge:99};
}

/* ---------- visible chunk content ---------- */
const world={buildings:[],lights:[],signs:[],gantries:[],tunnels:[],barriers:[],boosts:[]};
let builtChunk=-99999;

function buildWorld(fromChunk,toChunk){
  world.buildings.length=0;world.lights.length=0;world.signs.length=0;
  world.gantries.length=0;world.tunnels.length=0;world.barriers.length=0;world.boosts.length=0;
  for(let c=fromChunk;c<=toChunk;c++){
    const r=mulberry32((c*2654435761)^0x9e3779b9);
    const lr=mulberry32((c*40503+17)^0x2545F491);
    const z0=c*CHUNK, z1=z0+CHUNK;
    const ti=tunnelInfo(c);
    if(ti.on){
      world.tunnels.push({c,z0,z1,edge:ti.edge});
      // tunnel shell is built in the props batch (below)
      continue;
    }
    for(let side=-1;side<=1;side+=2){
      // ---- buildings (anchored to the curving highway) ----
      const n=1+Math.floor(r()*2.4);
      for(let i=0;i<n;i++){
        const depth=9+r()*16;
        const dist=13.5+r()*13.0+depth*0.5;
        const w=8+r()*16;             // along the road
        const h=16+Math.pow(r(),1.6)*78;
        const cz=z0+r()*CHUNK;
        const f=roadFrame(cz,{});
        const cx=f.cx+f.rx*side*dist;
        const cy=f.cy+h*0.5;
        const yaw=f.yaw;
        const shade=0.105+r()*0.115;
        const bt=activeCity().build;
        const tint=r()<0.25?[shade*0.9*bt[0],shade*0.85*bt[1],shade*1.25*bt[2]]
                            :[shade*bt[0],shade*1.02*bt[1],shade*1.08*bt[2]];
        const bld={cx,cy,cz,sx:depth,sy:h,sz:w,tint,yaw,seed:r()*100};
        world.buildings.push(bld);
        // rooftop beacon
        if(r()<0.35){
          world.signs.push({x:cx,y:cy+h*0.5+1.2,z:cz,col:[1.0,0.15,0.25],sx:0.5,sy:0.5,sz:0.5,kind:'beacon',side});
        }
        // neon signage on the road-facing facade
        if(r()<0.75){
          const faceX=f.cx+f.rx*side*(dist-depth*0.5-0.30);
          const kind=r();
          const col=NEON[Math.floor(r()*NEON.length)];
          const fz=cz+(r()-0.5)*w*0.55;
          const nx=-side*f.rx;
          if(kind<0.40){                     // vertical banner
            const sy=5+r()*12, sz=1.0+r()*1.0;
            const y=f.cy+4+r()*Math.max(2,h-9);
            world.signs.push({x:faceX,y,z:fz,col,nx,sx:0.30,sy,sz,kind:'banner',seed:r()*10,side});
          }else if(kind<0.76){              // horizontal strip
            world.signs.push({x:faceX,y:f.cy+4+r()*Math.max(4,h*0.55),z:fz,
              col,nx,sx:0.30,sy:0.6+r()*0.8,sz:2.2+r()*4.0,kind:'strip',seed:r()*10,side});
          }else{                            // panel
            world.signs.push({x:faceX,y:f.cy+5+r()*Math.max(3,h-11),z:fz,
              col,nx,sx:0.28,sy:1.4+r()*2.0,sz:1.1+r()*1.3,kind:'panel',seed:r()*10,side});
          }
        }
      }
      // ---- street light ----
      if(lr()<0.82) world.lights.push({z:z0+lr()*CHUNK,side});
      // ---- barrier ----
      world.barriers.push({z0,z1,side});
    }
    // ---- boost strip (one every three chunks, deterministic) ----
    if(c%3===1){
      const rb=mulberry32((c*99991+77)^0x51ed270b);
      world.boosts.push({z:z0+8+rb()*8,lat:LANES[Math.floor(rb()*LANES.length)],hit:false});
    }
    // ---- overhead gantry ----
    if(c%6===3){
      world.gantries.push({z:z0+CHUNK*0.5});
    }
  }
}

/* ---------- road mesh ---------- */
const roadBatch=newBatch(4000);
const roadMesh=makeMesh(LAYOUT_SOLID,4000);
let roadFromBuilt=-99999;
function buildRoad(fromZ,toZ){
  batchReset(roadBatch);
  const step=6;
  const GW=GROUND_W;
  const a={};
  const base=roadBatch.nv;
  let prevRX=null,prevRZ=null;
  for(let z=fromZ;z<=toZ;z+=step){
    roadFrame(z,a);
    /* mitre the cross-sections so consecutive quads share an exact edge:
       perpendicular sections would overlap/gap on curves and z-fight */
    let mx,mz,scale;
    if(prevRX===null){ mx=a.rx; mz=a.rz; scale=1; }
    else{
      mx=prevRX+a.rx; mz=prevRZ+a.rz;
      const ml=Math.hypot(mx,mz)||1; mx/=ml; mz/=ml;
      const d=mx*a.rx+mz*a.rz;
      scale=1/Math.max(0.30,d);
    }
    prevRX=a.rx; prevRZ=a.rz;
    const ox=mx*GW*scale, oz=mz*GW*scale;
    const o=roadBatch.nv*12;
    const lx=a.cx-ox, lz=a.cz-oz;
    const rx=a.cx+ox, rz=a.cz+oz;
    roadBatch.v[o]=lx;roadBatch.v[o+1]=a.cy;roadBatch.v[o+2]=lz;
    roadBatch.v[o+3]=a.ux;roadBatch.v[o+4]=a.uy;roadBatch.v[o+5]=a.uz;
    roadBatch.v[o+6]=1;roadBatch.v[o+7]=1;roadBatch.v[o+8]=1;
    roadBatch.v[o+9]=-GW;roadBatch.v[o+10]=z;roadBatch.v[o+11]=0;
    const o2=o+12;
    roadBatch.v[o2]=rx;roadBatch.v[o2+1]=a.cy;roadBatch.v[o2+2]=rz;
    roadBatch.v[o2+3]=a.ux;roadBatch.v[o2+4]=a.uy;roadBatch.v[o2+5]=a.uz;
    roadBatch.v[o2+6]=1;roadBatch.v[o2+7]=1;roadBatch.v[o2+8]=1;
    roadBatch.v[o2+9]=GW;roadBatch.v[o2+10]=z;roadBatch.v[o2+11]=0;
    roadBatch.nv+=2;
    if(roadBatch.nv>=4){
      /* vertex order is left,right,left+1,right+1 -> the diagonal must be
         left->right+1, otherwise the second triangle is wound inside-out
         and back-face culling deletes half the road */
      const q=base+(roadBatch.nv-4);
      roadBatch.i[roadBatch.ni++]=q;roadBatch.i[roadBatch.ni++]=q+1;roadBatch.i[roadBatch.ni++]=q+3;
      roadBatch.i[roadBatch.ni++]=q;roadBatch.i[roadBatch.ni++]=q+3;roadBatch.i[roadBatch.ni++]=q+2;
    }
  }
  batchToMesh(roadBatch,roadMesh);
}

/* ---------- static city props (barriers, poles, tunnels, gantries) ---------- */
const propsBatch=newBatch(26000);
const propsMesh=makeMesh(LAYOUT_SOLID,26000);
const CONCRETE=[0.105,0.110,0.130];
const DARKMETAL=[0.085,0.090,0.105];
function buildProps(){
  batchReset(propsBatch);
  const f={},f2={};
  // barriers
  for(const b of world.barriers){
    const zmid=(b.z0+b.z1)*0.5;
    roadFrame(zmid,f);
    const cx=f.cx+f.rx*b.side*BARRIER, cz=f.cz+f.rz*b.side*BARRIER;
    const yaw=f.yaw;
    const len=b.z1-b.z0;
    pushBox(propsBatch,cx,f.cy+0.50,cz,0.42,1.00,len,CONCRETE,0,yaw);
    // reflective top strip
    pushBox(propsBatch,cx+f.rx*(-b.side)*0.24,f.cy+1.02,cz,0.06,0.10,len,[0.55,0.28,0.06],1,yaw);
    // base kerb
    pushBox(propsBatch,cx,f.cy+0.10,cz,0.70,0.20,len,[0.035,0.037,0.044],0,yaw);
  }
  // street lights
  for(const L of world.lights){
    roadFrame(L.z,f);
    const side=L.side;
    const bx=f.cx+f.rx*side*(BARRIER+0.55), bz=f.cz+f.rz*side*(BARRIER+0.55);
    const h=9.2;
    pushBox(propsBatch,bx,f.cy+h*0.5,bz,0.26,h,0.26,DARKMETAL,0,f.yaw);
    // arm reaching over road
    const ax=f.cx+f.rx*side*(BARRIER-1.6), az=f.cz+f.rz*side*(BARRIER-1.6);
    pushBox(propsBatch,(bx+ax)/2,f.cy+h-0.25,(bz+az)/2,0.20,0.20,Math.hypot(ax-bx,az-bz)+0.4,DARKMETAL,0,
      Math.atan2(ax-bx,az-bz));
    // lamp head
    pushBox(propsBatch,ax,f.cy+h-0.42,az,0.62,0.20,0.42,[1.0,0.82,0.55],1,f.yaw);
    pushBox(propsBatch,ax,f.cy+h-0.56,az,0.50,0.08,0.34,[1.0,0.72,0.42],1,f.yaw);
  }
  // gantries
  for(const G of world.gantries){
    roadFrame(G.z,f);
    const yaw=f.yaw;
    const L=ROAD_HW+2.2;
    const lx=f.cx-f.rx*L, lz=f.cz-f.rz*L;
    const rx2=f.cx+f.rx*L, rz2=f.cz+f.rz*L;
    pushBox(propsBatch,lx,f.cy+3.1,lz,0.55,6.2,0.55,DARKMETAL,0,yaw);
    pushBox(propsBatch,rx2,f.cy+3.1,rz2,0.55,6.2,0.55,DARKMETAL,0,yaw);
    pushBox(propsBatch,f.cx,f.cy+6.0,f.cz,L*2+0.6,0.75,0.42,[0.07,0.075,0.09],0,yaw);
    // segmented neon strip (reads as a lit gantry, not one hard bar) + sign panels
    const col=NEON[Math.floor(hash1(G.z*0.013)*NEON.length)];
    const nSeg=7;
    for(let sgi=0;sgi<nSeg;sgi++){
      const t=(sgi+0.5)/nSeg;
      const off=(t-0.5)*(L*1.45);
      const c2=(sgi%3===0)?neonShift(col,0.30):col;
      pushBox(propsBatch,f.cx+f.rx*off,f.cy+5.52,f.cz+f.rz*off,
        0.16,0.10,(L*1.45)/nSeg*0.62,[c2[0]*0.16,c2[1]*0.16,c2[2]*0.16],1,yaw);
    }
    pushBox(propsBatch,f.cx-f.rx*2.6,f.cy+4.6,f.cz-f.rz*2.6,0.16,1.5,3.6,[0.05,0.06,0.09],0,yaw);
    pushBox(propsBatch,f.cx-f.rx*2.6,f.cy+4.6,f.cz-f.rz*2.6,0.08,1.1,3.1,[col[0]*0.34,col[1]*0.34,col[2]*0.34],1,yaw);
    pushBox(propsBatch,f.cx+f.rx*2.6,f.cy+4.6,f.cz+f.rz*2.6,0.16,1.5,3.6,[0.05,0.06,0.09],0,yaw);
    pushBox(propsBatch,f.cx+f.rx*2.6,f.cy+4.6,f.cz+f.rz*2.6,0.08,1.1,3.1,[col[2]*0.34,col[0]*0.34,col[1]*0.34],1,yaw);
  }
  // tunnels (one entry per chunk; emit once, centred in the chunk)
  for(const T of world.tunnels){
    const zMid=(T.z0+T.z1)*0.5;
    roadFrame(zMid,f);
    const yaw=f.yaw;
    const H=7.6, W=ROAD_HW+1.5, len=T.z1-T.z0;
    for(let side=-1;side<=1;side+=2){
      pushBox(propsBatch,f.cx+f.rx*side*W,f.cy+H/2,f.cz+f.rz*side*W,1.4,H,len,[0.06,0.062,0.072],0,yaw);
      // wall light strip
      pushBox(propsBatch,f.cx+f.rx*side*(W-0.72),f.cy+2.6,f.cz+f.rz*side*(W-0.72),0.08,0.22,len*0.7,[0.9,0.55,0.16],1,yaw);
      pushBox(propsBatch,f.cx+f.rx*side*(W-0.72),f.cy+5.4,f.cz+f.rz*side*(W-0.72),0.08,0.16,len*0.7,[0.3,0.75,1.0],1,yaw);
    }
    // ceiling
    pushBox(propsBatch,f.cx,f.cy+H+0.45,f.cz,W*2+1.6,0.9,len,[0.055,0.058,0.066],0,yaw);
    // ceiling lamps
    for(let k=0;k<4;k++){
      const lzz=T.z0+(k+0.5)/4*len;
      const ff=roadFrame(lzz,f2);
      pushBox(propsBatch,ff.cx,ff.cy+H-0.06,ff.cz,2.4,0.10,0.9,[1.0,0.88,0.66],1,ff.yaw);
    }
    // portal lintel at the first and last chunk of a tunnel run
    if(T.edge===0){
      pushBox(propsBatch,f.cx,f.cy+H+0.1,f.cz,W*2+2.0,1.2,1.0,[0.05,0.05,0.06],0,yaw);
      pushBox(propsBatch,f.cx,f.cy+H-0.55,f.cz,W*2+1.6,0.22,0.3,[1.0,0.25,0.35],1,yaw);
    }
  }
  batchToMesh(propsBatch,propsMesh);
}

/* ---------- buildings mesh ---------- */
const bldBatch=newBatch(30000);
const bldMesh=makeMesh(LAYOUT_SOLID,30000);
function buildBuildings(){
  batchReset(bldBatch);
  for(const b of world.buildings){
    pushBox(bldBatch,b.cx,b.cy,b.cz,b.sx,b.sy,b.sz,b.tint,0,b.yaw,[b.seed*3.1,b.seed*1.7,b.seed]);
    // roof cap
    pushBox(bldBatch,b.cx,b.cy+b.sy/2+0.25,b.cz,b.sx*0.96,0.5,b.sz*0.96,[b.tint[0]*0.7,b.tint[1]*0.7,b.tint[2]*0.8],0,b.yaw,[b.seed*2.2,b.seed*1.1,b.seed]);
  }
  batchToMesh(bldBatch,bldMesh);
}

/* ---------- sign mesh (emissive panels) ---------- */
const signBatch=newBatch(20000);
const signMesh=makeMesh(LAYOUT_SOLID,20000);
function neonShift(c,k){
  return [c[0]*0.25+k*0.55,c[1]*0.25+k*0.30,c[2]*0.25+k*0.85];
}
function buildSigns(){
  batchReset(signBatch);
  for(const s of world.signs){
    if(s.kind==='beacon'){
      pushBox(signBatch,s.x,s.y,s.z,s.sx,s.sy,s.sz,s.col,1,0);
      continue;
    }
    const nx=s.nx||0;
    const back=s.x-nx*(s.sx*0.5+0.10);
    pushBox(signBatch,back,s.y,s.z,s.sx*0.45,s.sy*1.12,s.sz*1.10,[0.022,0.023,0.030],0,0);
    const rnd=hash1((s.z||0)*0.37+(s.y||0)*0.11);
    if(s.kind==='banner'){
      const n=3+Math.floor(rnd*3);
      const seg=s.sy/n;
      for(let k=0;k<n;k++){
        const y=s.y-s.sy*0.5+seg*(k+0.5);
        const c=(k%2===0)?s.col:neonShift(s.col,0.35+rnd*0.4);
        pushBox(signBatch,s.x,y,s.z,s.sx,seg*0.70,s.sz*0.80,c,1,0);
      }
      pushBox(signBatch,s.x,s.y,s.z,s.sx*1.05,s.sy*1.0,s.sz*0.12,[0.05,0.05,0.06],0,0);
    }else if(s.kind==='strip'){
      const n=2+Math.floor(rnd*3);
      const seg=s.sz/n;
      for(let k=0;k<n;k++){
        const z=s.z-s.sz*0.5+seg*(k+0.5);
        const c=(k%2===0)?s.col:neonShift(s.col,0.4);
        pushBox(signBatch,s.x,s.y,z,s.sx*0.9,s.sy*0.80,seg*0.66,c,1,0);
      }
    }else{
      for(let i=0;i<2;i++)for(let j=0;j<3;j++){
        const c=(i+j)%3===0?s.col:neonShift(s.col,0.25+rnd*0.5);
        pushBox(signBatch,s.x,s.y-s.sy*0.28+j*s.sy*0.28,s.z-s.sz*0.3+i*s.sz*0.3,
          s.sx*0.85,s.sy*0.20,s.sz*0.22,c,1,0);
      }
    }
  }
  batchToMesh(signBatch,signMesh);
  buildStaticGlows();
}

