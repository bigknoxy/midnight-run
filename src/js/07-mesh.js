/* ============================================================
   MESH INFRASTRUCTURE
   ============================================================ */
const LAYOUT_SOLID={names:['aPos','aNrm','aCol','aAux'],sizes:[3,3,3,3],offs:[0,12,24,36],stride:48};
const LAYOUT_GLOW={names:['aPos','aUV','aCol','aPar'],sizes:[3,2,3,2],offs:[0,12,20,28],stride:40};

function makeMesh(layout,maxVerts){
  const m={layout,maxVerts,nv:0,ni:0,
    v:new Float32Array(maxVerts*layout.stride/4),
    i:new Uint16Array(maxVerts*3),
    vbo:gl.createBuffer(),ibo:gl.createBuffer()};
  gl.bindBuffer(gl.ARRAY_BUFFER,m.vbo);
  gl.bufferData(gl.ARRAY_BUFFER,m.v.byteLength,gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,m.ibo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,m.i.byteLength,gl.DYNAMIC_DRAW);
  return m;
}
function uploadMesh(m){
  gl.bindBuffer(gl.ARRAY_BUFFER,m.vbo);
  gl.bufferSubData(gl.ARRAY_BUFFER,0,m.v.subarray(0,m.nv*(m.layout.stride/4)));
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,m.ibo);
  gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER,0,m.i.subarray(0,m.ni));
}
function bindMesh(prog,m,layout){
  const L=layout||m.layout;
  gl.bindBuffer(gl.ARRAY_BUFFER,m.vbo);
  const st=L.stride;
  let mask=0;
  for(let k=0;k<L.names.length;k++){
    const loc=A(prog,L.names[k]);
    if(loc<0)continue;
    mask|=(1<<loc);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc,L.sizes[k],gl.FLOAT,false,st,L.offs[k]);
  }
  setAttribState(mask);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,m.ibo);
}

/* ---------- solid geometry batch ---------- */
function newBatch(maxVerts,fpv){
  fpv=fpv||12;
  return {v:new Float32Array(maxVerts*fpv),i:new Uint16Array(maxVerts*3),nv:0,ni:0,maxVerts,fpv};
}
function batchReset(b){b.nv=0;b.ni=0;}
function batchToMesh(b,m){
  const fv=m.layout.stride/4;
  const n=Math.min(b.nv,m.maxVerts);
  m.v.set(b.v.subarray(0,n*fv));m.nv=n;
  // keep only whole triangles whose indices are in range, so an overflow can
  // never make gl.drawElements reject the entire mesh
  const limit=Math.min(b.ni,m.maxVerts*3,m.i.length);
  let out=0;
  for(let k=0;k+2<limit;k+=3){
    const a=b.i[k],c=b.i[k+1],d=b.i[k+2];
    if(a<n&&c<n&&d<n){m.i[out++]=a;m.i[out++]=c;m.i[out++]=d;}
  }
  m.ni=out;
  uploadMesh(m);
}
const FACES=[
 {n:[0,0,1], c:[[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]], u:'x', v:'y'},
 {n:[0,0,-1],c:[[1,-1,-1],[-1,-1,-1],[-1,1,-1],[1,1,-1]], u:'x', v:'y'},
 {n:[1,0,0], c:[[1,-1,1],[1,-1,-1],[1,1,-1],[1,1,1]], u:'z', v:'y'},
 {n:[-1,0,0],c:[[-1,-1,-1],[-1,-1,1],[-1,1,1],[-1,1,-1]], u:'z', v:'y'},
 {n:[0,1,0], c:[[-1,1,1],[1,1,1],[1,1,-1],[-1,1,-1]], u:'x', v:'z'},
 {n:[0,-1,0],c:[[-1,-1,-1],[1,-1,-1],[1,-1,1],[-1,-1,1]], u:'x', v:'z'}
];
/* push an axis-aligned (optionally yaw-rotated) box into a batch */
function pushBox(b,cx,cy,cz,sx,sy,sz,col,emis,yaw,uvOff){
  if(b.nv+24>b.maxVerts||b.ni+36>b.i.length)return;
  const cs=Math.cos(yaw||0),sn=Math.sin(yaw||0);
  const uo=uvOff||[0,0,0];
  for(let f=0;f<6;f++){
    const F=FACES[f];
    const base=b.nv;
    for(let k=0;k<4;k++){
      const c=F.c[k];
      let px=c[0]*sx*0.5, py=c[1]*sy*0.5, pz=c[2]*sz*0.5;
      let wx=px*cs+pz*sn+cx, wy=py+cy, wz=-px*sn+pz*cs+cz;
      let nx=F.n[0],ny=F.n[1],nz=F.n[2];
      const nwx=nx*cs+nz*sn, nwz=-nx*sn+nz*cs;
      let uu,vv;
      if(F.u==='x')uu=wx; else uu=wz;
      if(F.v==='y')vv=wy; else vv=wz;
      const o=b.nv*12;
      b.v[o]=wx;b.v[o+1]=wy;b.v[o+2]=wz;
      b.v[o+3]=nwx;b.v[o+4]=ny;b.v[o+5]=nwz;
      b.v[o+6]=col[0];b.v[o+7]=col[1];b.v[o+8]=col[2];
      b.v[o+9]=uu+uo[0];b.v[o+10]=vv+uo[1];b.v[o+11]=emis?1:(uo[2]||0);
      b.nv++;
    }
    b.i[b.ni++]=base;b.i[b.ni++]=base+1;b.i[b.ni++]=base+2;
    b.i[b.ni++]=base;b.i[b.ni++]=base+2;b.i[b.ni++]=base+3;
  }
}
/* generic quad from 4 world points (ccw), flat normal, uv 0..1 */
/* loft: array of sections, each an array of [x,y] profile points (same length) */
function pushLoft(b,sections,col,em,capFront,capBack){
  const n=sections[0].pts.length;
  const segs=(sections.length-1)*n, caps=(capFront?1:0)+(capBack?1:0);
  if(b.nv+segs*4+caps*(n+1)>b.maxVerts||b.ni+segs*6+caps*n*3>b.i.length)return;
  for(let s=0;s<sections.length-1;s++){
    const A=sections[s],B=sections[s+1];
    for(let k=0;k<n;k++){
      const k2=(k+1)%n;
      const a0=A.pts[k],a1=A.pts[k2],b0=B.pts[k],b1=B.pts[k2];
      const e1=[b0[0]-a0[0],b0[1]-a0[1],b0[2]-a0[2]];
      const e2=[a1[0]-a0[0],a1[1]-a0[1],a1[2]-a0[2]];
      let nx=e1[1]*e2[2]-e1[2]*e2[1], ny=e1[2]*e2[0]-e1[0]*e2[2], nz=e1[0]*e2[1]-e1[1]*e2[0];
      const l=Math.hypot(nx,ny,nz)||1;nx/=l;ny/=l;nz/=l;
      const base=b.nv;
      const pts=[a0,a1,b1,b0];
      for(let m2=0;m2<4;m2++){
        const o=b.nv*12;
        b.v[o]=pts[m2][0];b.v[o+1]=pts[m2][1];b.v[o+2]=pts[m2][2];
        b.v[o+3]=nx;b.v[o+4]=ny;b.v[o+5]=nz;
        b.v[o+6]=col[0];b.v[o+7]=col[1];b.v[o+8]=col[2];
        b.v[o+9]=0;b.v[o+10]=0;b.v[o+11]=em?1:0;
        b.nv++;
      }
      b.i[b.ni++]=base;b.i[b.ni++]=base+2;b.i[b.ni++]=base+1;
      b.i[b.ni++]=base;b.i[b.ni++]=base+3;b.i[b.ni++]=base+2;
    }
  }
  // caps (triangle fan around centroid)
  function cap(sec,flip){
    const base=b.nv;
    const cx=sec.pts.reduce((s,p)=>s+p[0],0)/n;
    const cy=sec.pts.reduce((s,p)=>s+p[1],0)/n;
    const cz=sec.z;
    const o=b.nv*12;
    b.v[o]=cx;b.v[o+1]=cy;b.v[o+2]=cz;
    b.v[o+3]=0;b.v[o+4]=0;b.v[o+5]=flip?-1:1;
    b.v[o+6]=col[0];b.v[o+7]=col[1];b.v[o+8]=col[2];
    b.v[o+9]=0;b.v[o+10]=0;b.v[o+11]=em?1:0;
    b.nv++;
    for(let k=0;k<n;k++){
      const p=sec.pts[k];
      const o2=b.nv*12;
      b.v[o2]=p[0];b.v[o2+1]=p[1];b.v[o2+2]=p[2];
      b.v[o2+3]=0;b.v[o2+4]=0;b.v[o2+5]=flip?-1:1;
      b.v[o2+6]=col[0];b.v[o2+7]=col[1];b.v[o2+8]=col[2];
      b.v[o2+9]=0;b.v[o2+10]=0;b.v[o2+11]=em?1:0;
      b.nv++;
    }
    for(let k=0;k<n;k++){
      const a=base+1+k, c=base+1+((k+1)%n);
      if(flip){b.i[b.ni++]=base;b.i[b.ni++]=a;b.i[b.ni++]=c;}
      else{b.i[b.ni++]=base;b.i[b.ni++]=c;b.i[b.ni++]=a;}
    }
  }
  if(capFront)cap(sections[0],true);
  if(capBack)cap(sections[sections.length-1],false);
}
/* cylinder along X axis */
function pushCylinderX(b,cx,cy,cz,radius,halfLen,seg,col,em,capCol){
  if(b.nv+seg*4+2*(seg+1)>b.maxVerts||b.ni+seg*6+2*seg*3>b.i.length)return;
  const base=b.nv;
  for(let s=0;s<seg;s++){
    const a0=s/seg*TAU, a1=(s+1)/seg*TAU;
    const p0=[cx-halfLen,cy+Math.sin(a0)*radius,cz+Math.cos(a0)*radius];
    const p1=[cx-halfLen,cy+Math.sin(a1)*radius,cz+Math.cos(a1)*radius];
    const p2=[cx+halfLen,cy+Math.sin(a1)*radius,cz+Math.cos(a1)*radius];
    const p3=[cx+halfLen,cy+Math.sin(a0)*radius,cz+Math.cos(a0)*radius];
    const o=b.nv*12;
    const nx=0,ny=Math.sin((a0+a1)/2),nz=Math.cos((a0+a1)/2);
    const ps=[p0,p1,p2,p3];
    for(let k=0;k<4;k++){
      const oo=b.nv*12;
      b.v[oo]=ps[k][0];b.v[oo+1]=ps[k][1];b.v[oo+2]=ps[k][2];
      b.v[oo+3]=nx;b.v[oo+4]=ny;b.v[oo+5]=nz;
      b.v[oo+6]=col[0];b.v[oo+7]=col[1];b.v[oo+8]=col[2];
      b.v[oo+9]=0;b.v[oo+10]=0;b.v[oo+11]=em?1:0;
      b.nv++;
    }
    b.i[b.ni++]=base+s*4;b.i[b.ni++]=base+s*4+2;b.i[b.ni++]=base+s*4+1;
    b.i[b.ni++]=base+s*4;b.i[b.ni++]=base+s*4+3;b.i[b.ni++]=base+s*4+2;
  }
  // flat caps
  for(let side=0;side<2;side++){
    const x=cx+(side?halfLen:-halfLen);
    const sgn=side?1:-1;
    const c=capCol||col;
    const cbase=b.nv;
    const o=b.nv*12;
    b.v[o]=x;b.v[o+1]=cy;b.v[o+2]=cz;
    b.v[o+3]=sgn;b.v[o+4]=0;b.v[o+5]=0;
    b.v[o+6]=c[0];b.v[o+7]=c[1];b.v[o+8]=c[2];
    b.v[o+9]=0;b.v[o+10]=0;b.v[o+11]=em?1:0;b.nv++;
    for(let s=0;s<seg;s++){
      const a=s/seg*TAU;
      const oo=b.nv*12;
      b.v[oo]=x;b.v[oo+1]=cy+Math.sin(a)*radius;b.v[oo+2]=cz+Math.cos(a)*radius;
      b.v[oo+3]=sgn;b.v[oo+4]=0;b.v[oo+5]=0;
      b.v[oo+6]=c[0];b.v[oo+7]=c[1];b.v[oo+8]=c[2];
      b.v[oo+9]=0;b.v[oo+10]=0;b.v[oo+11]=em?1:0;b.nv++;
    }
    for(let s=0;s<seg;s++){
      const a=cbase+1+s, d=cbase+1+((s+1)%seg);
      if(side){b.i[b.ni++]=cbase;b.i[b.ni++]=d;b.i[b.ni++]=a;}
      else{b.i[b.ni++]=cbase;b.i[b.ni++]=a;b.i[b.ni++]=d;}
    }
  }
}

/* ============================================================
   PLAYER SUPERCAR  (lofted body, glass canopy, aero, lights)
   ============================================================ */
let CAR_BLACK=[0.030,0.032,0.040];
let CAR_GLASS=[0.030,0.055,0.085];
let CAR_TAIL=[1.0,0.10,0.13];
let CAR_ACCENT=[0.25,0.85,1.0];
const CAR_DARK=[0.015,0.016,0.021];
function buildPlayerCar(){
  const b=newBatch(9000);
  // ---- main body loft (8-point profile) ----
  function prof(hw,yb,yt,tw,z){
    const t=tw*hw;
    return [[-hw*0.55,yb,z],[-hw,yb+0.10,z],[-hw,yt-0.14,z],[-t,yt,z],
            [t,yt,z],[hw,yt-0.14,z],[hw,yb+0.10,z],[hw*0.55,yb,z]];
  }
  const secs=[
    {z:-2.14,pts:prof(0.93,0.30,0.78,0.55,-2.14)},
    {z:-1.86,pts:prof(1.00,0.24,0.90,0.52,-1.86)},
    {z:-1.20,pts:prof(1.03,0.20,0.98,0.50,-1.20)},
    {z:-0.30,pts:prof(1.04,0.18,1.00,0.50,-0.30)},
    {z: 0.55,pts:prof(1.03,0.17,0.98,0.50, 0.55)},
    {z: 1.25,pts:prof(1.01,0.18,0.88,0.55, 1.25)},
    {z: 1.80,pts:prof(0.96,0.20,0.72,0.60, 1.80)},
    {z: 2.12,pts:prof(0.86,0.24,0.60,0.65, 2.12)}
  ];
  pushLoft(b,secs,CAR_BLACK,false,true,true);
  // belt-line crease strip (side, subtle lighter)
  // ---- glass canopy ----
  function gprof(hw,yb,yt,tw,z){
    const t=tw*hw, ys=Math.max(yb,yt-0.06);
    return [[-hw,yb,z],[-hw,ys,z],[-t,yt,z],[t,yt,z],[hw,ys,z],[hw,yb,z]];
  }
  const glass=[
    {z:-1.05,pts:gprof(0.86,0.99,1.10,0.62,-1.05)},
    {z:-0.55,pts:gprof(0.90,0.99,1.31,0.60,-0.55)},
    {z: 0.15,pts:gprof(0.88,0.99,1.33,0.60, 0.15)},
    {z: 0.62,pts:gprof(0.82,0.99,1.20,0.62, 0.62)},
    {z: 0.98,pts:gprof(0.72,0.99,1.02,0.68, 0.98)}
  ];
  pushLoft(b,glass,CAR_GLASS,false,true,true);
  // ---- aero ----
  pushBox(b, 0,0.13, 2.02, 1.86,0.10,0.62, CAR_DARK,0, 0);      // front splitter
  pushBox(b, 0,0.16,-2.02, 1.80,0.12,0.60, CAR_DARK,0, 0);      // diffuser
  pushBox(b,-1.00,0.30, 0.15, 0.10,0.22,2.40, CAR_DARK,0, 0);   // side skirts
  pushBox(b, 1.00,0.30, 0.15, 0.10,0.22,2.40, CAR_DARK,0, 0);
  pushBox(b,-0.62,0.62,-2.02, 0.10,0.34,0.24, CAR_DARK,0, 0);   // wing uprights
  pushBox(b, 0.62,0.62,-2.02, 0.10,0.34,0.24, CAR_DARK,0, 0);
  pushBox(b, 0,0.98,-2.06, 1.86,0.07,0.46, CAR_DARK,0, 0);      // rear wing
  pushBox(b,-1.06,1.00, 0.55, 0.26,0.07,0.10, CAR_DARK,0, 0);   // mirrors
  pushBox(b, 1.06,1.00, 0.55, 0.26,0.07,0.10, CAR_DARK,0, 0);
  pushBox(b,-1.02,0.94, 0.55, 0.12,0.10,0.08, CAR_DARK,0, 0);
  pushBox(b, 1.02,0.94, 0.55, 0.12,0.10,0.08, CAR_DARK,0, 0);
  // hood vents
  pushBox(b,-0.46,0.99, 1.35, 0.34,0.04,0.50, [0.008,0.008,0.012],0,0);
  pushBox(b, 0.46,0.99, 1.35, 0.34,0.04,0.50, [0.008,0.008,0.012],0,0);
  // ---- lights ----
  pushBox(b,-0.62,0.72, 2.06, 0.62,0.13,0.10, [1.0,0.94,0.78],1, 0);  // headlights
  pushBox(b, 0.62,0.72, 2.06, 0.62,0.13,0.10, [1.0,0.94,0.78],1, 0);
  pushBox(b, 0,0.78,-2.10, 1.60,0.14,0.08, CAR_TAIL,1, 0);    // tail bar
  pushBox(b,-0.80,0.74,-2.10, 0.20,0.20,0.06, CAR_TAIL,1, 0);
  pushBox(b, 0.80,0.74,-2.10, 0.20,0.20,0.06, CAR_TAIL,1, 0);
  pushBox(b, 0,0.99,-0.20, 0.14,0.10,0.10, CAR_TAIL,1, 0);    // brake light
  // exhausts
  pushCylinderX(b,-0.42,0.36,-2.06,0.075,0.09,12,[0.12,0.12,0.14],0,[0.05,0.05,0.06]);
  pushCylinderX(b, 0.42,0.36,-2.06,0.075,0.09,12,[0.12,0.12,0.14],0,[0.05,0.05,0.06]);
  // underbody glow panel (emissive red strip under car)
  pushBox(b, 0,0.10, 0.0, 1.30,0.03,3.20, [CAR_TAIL[0]*0.30,CAR_TAIL[1]*0.30,CAR_TAIL[2]*0.30],1, 0);
  return b;
}
function buildWheel(){
  const b=newBatch(1200);
  pushCylinderX(b,0,0,0,0.365,0.155,18,[0.020,0.020,0.024],0,[0.012,0.012,0.015]);
  pushCylinderX(b,0,0,0,0.235,0.165,18,[0.085,0.090,0.105],0,[0.16,0.17,0.19]);
  pushCylinderX(b,0,0,0,0.075,0.172,10,[0.35,0.36,0.40],0,[0.5,0.5,0.55]);
  // brake caliper glow
  pushBox(b,0,0.30,-0.06,0.10,0.14,0.10,[1.0,0.12,0.08],1,0);
  return b;
}
function buildTrafficCar(){
  const b=newBatch(1400);
  pushBox(b,0,0.62,0, 1.86,0.72,4.40, [1,1,1],0, 0);
  pushBox(b,0,1.12,-0.20, 1.62,0.52,2.30, [0.06,0.07,0.10],0, 0);
  pushBox(b,0,0.26,0, 1.94,0.22,4.30, [0.03,0.03,0.04],0, 0);
  pushBox(b,-0.62,0.66,2.20, 0.44,0.16,0.08, [1.0,0.93,0.75],1, 0);
  pushBox(b, 0.62,0.66,2.20, 0.44,0.16,0.08, [1.0,0.93,0.75],1, 0);
  pushBox(b,-0.56,0.80,-2.22, 0.42,0.16,0.08, [1.0,0.10,0.12],1, 0);
  pushBox(b, 0.56,0.80,-2.22, 0.42,0.16,0.08, [1.0,0.10,0.12],1, 0);
  pushCylinderX(b,-0.92,0.34, 1.35,0.34,0.13,14,[0.02,0.02,0.02],0);
  pushCylinderX(b, 0.92,0.34, 1.35,0.34,0.13,14,[0.02,0.02,0.02],0);
  pushCylinderX(b,-0.92,0.34,-1.35,0.34,0.13,14,[0.02,0.02,0.02],0);
  pushCylinderX(b, 0.92,0.34,-1.35,0.34,0.13,14,[0.02,0.02,0.02],0);
  return b;
}
function buildTrafficVan(){
  const b=newBatch(1800);
  // tall van body + cab, distinct high-mount amber markers
  pushBox(b,0,1.02,0, 2.05,1.50,4.80, [1,1,1],0, 0);
  pushBox(b,0,1.80,-0.60, 1.90,0.16,3.20, [0.07,0.08,0.11],0, 0);
  pushBox(b,0,0.34,0, 2.12,0.28,4.55, [0.03,0.03,0.04],0, 0);
  pushBox(b,-0.66,0.68,2.42, 0.46,0.18,0.08, [1.0,0.93,0.75],1, 0);
  pushBox(b, 0.66,0.68,2.42, 0.46,0.18,0.08, [1.0,0.93,0.75],1, 0);
  pushBox(b,-0.66,0.88,-2.42, 0.42,0.18,0.08, [1.0,0.10,0.12],1, 0);
  pushBox(b, 0.66,0.88,-2.42, 0.42,0.18,0.08, [1.0,0.10,0.12],1, 0);
  for(const x of [-0.62,0,0.62])pushBox(b,x,1.92,2.36, 0.26,0.12,0.08, [1.0,0.62,0.10],1, 0);
  for(const x of [-0.62,0,0.62])pushBox(b,x,1.92,-2.36, 0.22,0.10,0.08, [1.0,0.18,0.10],1, 0);
  pushCylinderX(b,-1.02,0.36, 1.58,0.38,0.16,12,[0.02,0.02,0.02],0);
  pushCylinderX(b, 1.02,0.36, 1.58,0.38,0.16,12,[0.02,0.02,0.02],0);
  pushCylinderX(b,-1.02,0.36,-1.58,0.38,0.16,12,[0.02,0.02,0.02],0);
  pushCylinderX(b, 1.02,0.36,-1.58,0.38,0.16,12,[0.02,0.02,0.02],0);
  return b;
}
const wheelBatch=buildWheel();
const trafficBatch=buildTrafficCar();
const vanBatch=buildTrafficVan();
const carMesh=makeMesh(LAYOUT_SOLID,4000);
function rebuildCarMesh(){
  const sk=activeSkin();
  CAR_BLACK=sk.body; CAR_GLASS=sk.glass; CAR_TAIL=sk.tail; CAR_ACCENT=sk.accent;
  const b=buildPlayerCar();
  batchToMesh(b,carMesh);
}
rebuildCarMesh();
const wheelMesh=makeMesh(LAYOUT_SOLID,wheelBatch.nv);
batchToMesh(wheelBatch,wheelMesh);
const trafficMesh=makeMesh(LAYOUT_SOLID,trafficBatch.nv);
batchToMesh(trafficBatch,trafficMesh);
const vanMesh=makeMesh(LAYOUT_SOLID,vanBatch.nv);
batchToMesh(vanBatch,vanMesh);
