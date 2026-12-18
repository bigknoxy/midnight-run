/* ---------- programs ---------- */
function compile(type,src){
  const s=gl.createShader(type);
  gl.shaderSource(s,src);gl.compileShader(s);
  if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){
    console.error('shader error: '+gl.getShaderInfoLog(s)+'\n'+src.split('\n').map((l,i)=>(i+1)+': '+l).join('\n'));
    throw new Error('shader compile failed');
  }
  return s;
}
function program(vs,fs){
  const p=gl.createProgram();
  gl.attachShader(p,compile(gl.VERTEX_SHADER,vs));
  gl.attachShader(p,compile(gl.FRAGMENT_SHADER,fs));
  gl.linkProgram(p);
  if(!gl.getProgramParameter(p,gl.LINK_STATUS)){console.error('link error: '+gl.getProgramInfoLog(p));throw new Error('link failed');}
  p._u={};p._a={};
  return p;
}
function U(p,n){if(p._u[n]===undefined)p._u[n]=gl.getUniformLocation(p,n);return p._u[n];}
function A(p,n){if(p._a[n]===undefined)p._a[n]=gl.getAttribLocation(p,n);return p._a[n];}
const MAX_ATTRIBS=Math.min(16,Math.max(8,(gl.getParameter(gl.MAX_VERTEX_ATTRIBS)||8)|0));
let _attribMask=0;   // WebGL vertex-attribute enable state is context-global
function setAttribState(mask){
  const prev=_attribMask;
  for(let b=0;b<MAX_ATTRIBS;b++){
    if((prev&(1<<b))&&!(mask&(1<<b)))gl.disableVertexAttribArray(b);
  }
  _attribMask=mask;
}

/* ---- shared GLSL snippets ---- */
const COMMON_MATH=`
float hash21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float hash11(float p){return fract(sin(p*127.1)*43758.5453);}
float vnoise(float x){float i=floor(x),f=x-i;float u=f*f*(3.0-2.0*f);return mix(hash11(i),hash11(i+1.0),u);}
`;

/* ---- solid (lit geometry) ---- */
const VS_SOLID=`
attribute vec3 aPos;attribute vec3 aNrm;attribute vec3 aCol;attribute vec3 aAux;
uniform mat4 uVP,uModel;
varying vec3 vW,vN,vC,vA;
void main(){vec4 wp=uModel*vec4(aPos,1.0);vW=wp.xyz;vN=mat3(uModel)*aNrm;vC=aCol;vA=aAux;gl_Position=uVP*wp;}`;

const FS_SOLID=`
precision ${HIGHP?'highp':'mediump'} float;
varying vec3 vW,vN,vC,vA;
uniform vec3 uCamPos,uLightDir,uTint,uFogCol,uAmbSky,uAmbGnd,uLightCol;
uniform float uFogDensity,uEmis,uSpec,uRough,uRim,uAlpha;
${COMMON_MATH}
void main(){
  vec3 N=normalize(vN);
  vec3 V=normalize(uCamPos-vW);
  vec3 L=normalize(uLightDir);
  float ndl=max(dot(N,L),0.0);
  vec3 amb=mix(uAmbGnd,uAmbSky,N.y*0.5+0.5);
  vec3 col=vC*uTint*(amb+ndl*uLightCol);
  vec3 H=normalize(L+V);
  float sp=pow(max(dot(N,H),0.0),uRough)*uSpec;
  col+=sp*uLightCol;
  float fres=pow(1.0-max(dot(N,V),0.0),4.0);
  col+=fres*uRim*(0.25+0.75*max(N.y,0.0))*uTint*vec3(0.75,0.85,1.0);
  float em=step(0.5,vA.z);
  col=mix(col,vC*uTint*uEmis,em);
  float d=length(uCamPos-vW);
  float fog=1.0-exp(-d*uFogDensity);
  col=mix(col,uFogCol,clamp(fog*fog,0.0,1.0));
  gl_FragColor=vec4(col,uAlpha);
}`;

/* ---- buildings: procedural windows ---- */
const VS_BLDG=`
attribute vec3 aPos;attribute vec3 aNrm;attribute vec3 aCol;attribute vec3 aAux;
uniform mat4 uVP,uModel;
varying vec3 vW,vN,vC,vA;
void main(){vec4 wp=uModel*vec4(aPos,1.0);vW=wp.xyz;vN=mat3(uModel)*aNrm;vC=aCol;vA=aAux;gl_Position=uVP*wp;}`;

const FS_BLDG=`
precision ${HIGHP?'highp':'mediump'} float;
varying vec3 vW,vN,vC,vA;
uniform vec3 uCamPos,uLightDir,uFogCol,uAmbSky,uAmbGnd,uLightCol;
uniform float uFogDensity,uTime,uNeon;
${COMMON_MATH}
void main(){
  vec3 N=normalize(vN);
  vec3 V=normalize(uCamPos-vW);
  vec3 L=normalize(uLightDir);
  float ndl=max(dot(N,L),0.0);
  vec3 amb=mix(uAmbGnd,uAmbSky,N.y*0.5+0.5);
  vec3 facade=vC*(amb+ndl*uLightCol*0.7);

  float isSide=1.0-step(0.55,abs(N.y));
  vec2 g=vec2(2.90,3.40);
  vec2 cell=floor(vA.xy/g);
  float r=hash21(cell+vec2(vA.z*13.7,vA.z*7.1));
  vec2 f=fract(vA.xy/g);
  float win=step(0.22,f.x)*step(f.x,0.64)*step(0.30,f.y)*step(f.y,0.78)*isSide;
  float lit=step(0.62,r);
  vec3 wc=mix(vec3(0.55,0.78,1.00),vec3(1.00,0.80,0.52),hash21(cell+3.7));
  wc=mix(wc,vec3(1.00,0.42,0.72),step(0.90,hash21(cell+11.3)));
  wc=mix(wc,vec3(0.45,1.00,0.85),step(0.965,hash21(cell+5.1)));
  float br=0.30+0.70*hash21(cell+19.7);
  // mullions
  float mull=(1.0-smoothstep(0.0,0.045,min(f.x,1.0-f.x)))+(1.0-smoothstep(0.0,0.06,min(f.y,1.0-f.y)));
  facade*=1.0-0.45*clamp(mull,0.0,1.0);
  vec3 lit3=wc*br*0.72;
  float bdist=length(uCamPos-vW);
  float bdet=1.0-smoothstep(45.0,240.0,bdist);
  vec3 col=mix(facade,lit3,win*lit);
  col+=lit3*win*lit*0.40; // bleed
  /* distant facades settle into an average glow instead of a shimmering grid */
  col=mix(col,facade*0.62+vec3(0.26,0.30,0.40)*0.38,1.0-bdet);
  // subtle vertical gradient + rooftop darkness
  col*=mix(0.55,1.15,clamp(vA.y/26.0,0.0,1.0));
  float d=length(uCamPos-vW);
  float fog=1.0-exp(-d*uFogDensity);
  col=mix(col,uFogCol,clamp(fog*fog,0.0,1.0));
  gl_FragColor=vec4(col,1.0);
}`;

/* ---- road: wet asphalt ---- */
const VS_ROAD=`
attribute vec3 aPos;attribute vec3 aNrm;attribute vec3 aCol;attribute vec3 aAux;
uniform mat4 uVP,uModel;
varying vec3 vW,vN,vC,vA;
void main(){vec4 wp=uModel*vec4(aPos,1.0);vW=wp.xyz;vN=mat3(uModel)*aNrm;vC=aCol;vA=aAux;gl_Position=uVP*wp;}`;

const FS_ROAD=`
precision ${HIGHP?'highp':'mediump'} float;
varying vec3 vW,vN,vC,vA;
uniform vec3 uCamPos,uLightDir,uFogCol,uAmbSky,uAmbGnd,uLightCol;
uniform float uFogDensity,uHalfW,uTime,uWet,uPud,uAnalytic;
${COMMON_MATH}
float band(float x,float c,float w){return 1.0-smoothstep(w*0.55,w,abs(x-c));}
/* smooth value noise: no hard cell edges -> no moire bands */
float vnoise2(vec2 p){
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.0-2.0*f);
  float a=hash21(i);
  float b=hash21(i+vec2(1.0,0.0));
  float c=hash21(i+vec2(0.0,1.0));
  float d=hash21(i+vec2(1.0,1.0));
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}
void main(){
  float u=vA.x, z=vA.y;
  /* exact analytic surface normal - the mesh is only a coarse tessellation of it,
     so interpolating vertex normals would facet every 6 metres */
  float dx=${glslNum(RX1/RP1)}*cos(z/${glslNum(RP1)})+${glslNum(RX2/RP2)}*cos(z/${glslNum(RP2)})+${glslNum(RX3/RP3)}*cos(z/${glslNum(RP3)});
  float dy=${glslNum(RY1/RQ1)}*cos(z/${glslNum(RQ1)})+${glslNum(RY2/RQ2)}*cos(z/${glslNum(RQ2)});
  vec3 T=normalize(vec3(dx,dy,1.0));
  vec3 Rv=normalize(vec3(-T.z,0.0,T.x));
  vec3 N=(uAnalytic>0.5)?normalize(cross(Rv,T)):normalize(vN);
  vec3 V=normalize(uCamPos-vW);
  float dist=length(uCamPos-vW);
  /* high frequency detail fades with distance, exactly like a mip chain */
  float detail=1.0-smoothstep(14.0,110.0,dist);
  float aa=0.06+0.50*smoothstep(14.0,150.0,dist);
  float grain=vnoise2(vec2(u*1.7,z*1.7));
  float grain2=vnoise2(vec2(u*0.55,z*0.55));
  float outside=step(uHalfW+0.9,abs(u));
  vec3 base=vec3(0.072,0.078,0.098)*(0.86+grain*0.24*detail+grain2*0.16);
  base*=1.0-outside*0.38;
  /* wet patches: smooth, and flattened toward an average in the distance */
  float pud=smoothstep(0.42,0.86,vnoise2(vec2(u*0.16,z*0.12)+7.3));
  pud=mix(0.62,pud,0.40+0.60*detail);
  pud=mix(0.62,pud,uPud);
  /* lane markings */
  float dash=step(0.42,fract(z/11.0));
  float edge=band(abs(u),uHalfW-0.55,0.16+aa*0.45);
  float mid=band(abs(u),0.16,0.13+aa*0.45)+band(abs(u),0.42,0.11+aa*0.45);
  float lane=band(abs(u),uHalfW*0.5,0.13+aa*0.45)*dash;
  float paint=clamp(edge+mid+lane,0.0,1.0);
  vec3 paintCol=vec3(0.62,0.66,0.72);
  base=mix(base,paintCol*(0.86+0.28*(1.0-pud)),paint*0.95);
  /* wet reflection of the sky + neon haze */
  vec3 R=reflect(-V,N);
  float fres=pow(1.0-max(dot(N,V),0.0),3.5);
  vec3 refl=mix(uFogCol*1.30,vec3(0.105,0.120,0.165),clamp(R.y*1.6+0.12,0.0,1.0));
  float wet=uWet*mix(0.88,0.58+0.42*pud,0.40+0.60*detail);
  vec3 col=base*(0.95+0.95*uLightCol.g);
  col+=refl*wet*(0.45+fres*1.10);
  vec3 L=normalize(uLightDir);
  vec3 H=normalize(L+V);
  col+=pow(max(dot(N,H),0.0),90.0)*uLightCol*0.55*wet;
  float fog=1.0-exp(-dist*uFogDensity);
  col=mix(col,uFogCol,clamp(fog*fog,0.0,1.0));
  gl_FragColor=vec4(col,1.0);
}`;

/* ---- additive / alpha glow quads ---- */
const VS_GLOW=`
attribute vec3 aPos;attribute vec2 aUV;attribute vec3 aCol;attribute vec2 aPar;
uniform mat4 uVP,uModel;
varying vec2 vUV;varying vec3 vC;varying vec2 vP;varying vec3 vW;
void main(){vec4 wp=uModel*vec4(aPos,1.0);vW=wp.xyz;vUV=aUV;vC=aCol;vP=aPar;gl_Position=uVP*wp;}`;

const FS_GLOW=`
precision ${HIGHP?'highp':'mediump'} float;
varying vec2 vUV;varying vec3 vC;varying vec2 vP;varying vec3 vW;
uniform vec3 uCamPos,uFogCol;uniform float uFogDensity;
void main(){
  vec2 p=vUV*2.0-1.0;
  float d=(vP.y<0.5)?length(p):max(abs(p.x),abs(p.y));
  float a=clamp(1.0-d,0.0,1.0);
  a=a*a*(3.0-2.0*a);
  float dist=length(uCamPos-vW);
  float fog=exp(-dist*uFogDensity*0.9);
  float inten=vP.x*fog;
  gl_FragColor=vec4(vC*a*inten,a*inten);
}`;

/* ---- sky ---- */
const VS_QUAD=`attribute vec2 aP;varying vec2 vUV;void main(){vUV=aP*0.5+0.5;gl_Position=vec4(aP,0.9999,1.0);}`;
const FS_SKY=`
precision ${HIGHP?'highp':'mediump'} float;
varying vec2 vUV;
uniform vec3 uFwd,uRight,uUp,uFogCol,uSkyGlow,uSkyGlow2;
uniform float uTanFov,uAspect,uTime;
${COMMON_MATH}
void main(){
  vec3 dir=normalize(uFwd+uRight*((vUV.x*2.0-1.0)*uTanFov*uAspect)+uUp*((vUV.y*2.0-1.0)*uTanFov));
  float h=dir.y;
  vec3 col=mix(vec3(0.012,0.016,0.042),vec3(0.006,0.008,0.022),smoothstep(0.0,0.75,h));
  // city glow band
  float band=exp(-max(h,-0.05)*9.0);
  col+=uSkyGlow*band*0.85;
  col+=uSkyGlow2*exp(-max(h,-0.05)*22.0)*0.9;
  // stars
  float az=atan(dir.z,dir.x), el=asin(clamp(h,-1.0,1.0));
  vec2 sc=vec2(az*34.0,el*46.0);
  vec2 g=floor(sc);vec2 fr=fract(sc)-0.5;
  float rnd=hash21(g);
  if(h>0.02&&rnd>0.955){
    float d=length(fr);
    float tw=0.65+0.35*sin(uTime*2.3+rnd*30.0);
    float s=smoothstep(0.30,0.0,d)*tw;
    col+=vec3(0.85,0.92,1.0)*s*(0.4+0.6*rnd);
  }
  // moon
  vec3 moon=normalize(vec3(-0.42,0.52,-0.74));
  float md=dot(dir,moon);
  col+=vec3(0.9,0.94,1.0)*smoothstep(0.99955,0.99985,md)*1.3;
  col+=vec3(0.45,0.58,0.85)*pow(max(md,0.0),220.0)*0.55;
  // thin cloud bands
  float cl=vnoise(el*9.0+az*1.6+uTime*0.01);
  cl=smoothstep(0.55,0.95,cl)*smoothstep(0.42,0.02,abs(h-0.16));
  col=mix(col,col+vec3(0.16,0.10,0.22),cl*0.8);
  // horizon haze
  col=mix(uFogCol*1.05,col,smoothstep(-0.06,0.10,h));
  gl_FragColor=vec4(col,1.0);
}`;

/* ---- post ---- */
const FS_POST=`
precision ${HIGHP?'highp':'mediump'} float;
varying vec2 vUV;
uniform sampler2D uScene,uBloom;
uniform vec2 uRes;
uniform float uTime,uSpeed,uFlash,uBoost,uGrain,uVig,uBloomAmt;
${COMMON_MATH}
void main(){
  vec2 uv=vUV;
  vec2 c=uv-0.5;
  float r=length(c);
  // radial motion blur + chromatic aberration only when moving/boosting
  float amt=uSpeed*0.055+uBoost*0.045;
  vec3 col;
  if(amt>0.002){
    col=vec3(0.0);
    float wsum=0.0;
    for(int i=0;i<8;i++){
      float t=float(i)/7.0;
      vec2 su=uv-c*t*amt*(0.25+r);
      float w=1.0-t*0.55;
      col+=texture2D(uScene,su).rgb*w;wsum+=w;
    }
    col/=wsum;
    float ca=(0.0016+uSpeed*0.0055+uBoost*0.006)*(0.25+r*r*2.2);
    vec2 dirv=normalize(c+1e-6);
    float cr=texture2D(uScene,uv+dirv*ca).r;
    float cb=texture2D(uScene,uv-dirv*ca).b;
    col.r=mix(col.r,cr,0.85);col.b=mix(col.b,cb,0.85);
  }else{
    col=texture2D(uScene,uv).rgb;
  }
  // bloom (skip the sample when disabled)
  if(uBloomAmt>0.001)col+=texture2D(uBloom,uv).rgb*uBloomAmt;
  // speed streaks
  float ang=atan(c.y,c.x);
  float sidx=floor(ang*42.0);
  float rnd=hash11(sidx);
  float streak=step(0.82,rnd)*smoothstep(0.30,0.95,r);
  streak*=0.5+0.5*sin(r*22.0+uTime*30.0+rnd*20.0);
  col+=streak*(uSpeed*0.9+uBoost*0.9)*vec3(0.55,0.75,1.0)*0.16;
  // impact flash
  col+=vec3(1.0,0.22,0.30)*uFlash;
  // vignette + slight tint
  float vig=1.0-uVig*smoothstep(0.35,1.05,r);
  col*=vig;
  col*=vec3(0.98,1.0,1.06);
  // grain
  float g=hash21(uv*uRes+fract(uTime)*137.0)-0.5;
  col+=g*uGrain;
  // tonemap
  col=clamp(col*1.38,0.0,8.0);
  col=(col*(2.51*col+0.03))/(col*(2.43*col+0.59)+0.14);
  gl_FragColor=vec4(col,1.0);
}`;
const FS_BRIGHT=`
precision ${HIGHP?'highp':'mediump'} float;
varying vec2 vUV;uniform sampler2D uTex;uniform float uThresh;
void main(){
  vec3 c=texture2D(uTex,vUV).rgb;
  float l=max(max(c.r,c.g),c.b);
  float k=max(0.0,l-uThresh)/max(l,0.0001);
  gl_FragColor=vec4(c*k,1.0);
}`;
const FS_BLUR=`
precision ${HIGHP?'highp':'mediump'} float;
varying vec2 vUV;uniform sampler2D uTex;uniform vec2 uDir;
void main(){
  vec3 s=texture2D(uTex,vUV).rgb*0.2270270270;
  s+=texture2D(uTex,vUV+uDir*1.3846153846).rgb*0.3162162162;
  s+=texture2D(uTex,vUV-uDir*1.3846153846).rgb*0.3162162162;
  s+=texture2D(uTex,vUV+uDir*3.2307692308).rgb*0.0702702703;
  s+=texture2D(uTex,vUV-uDir*3.2307692308).rgb*0.0702702703;
  gl_FragColor=vec4(s,1.0);
}`;
