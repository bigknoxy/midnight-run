/* ============================================================
   RENDER
   ============================================================ */
const mModel=m4(),mVP=m4(),mProj=m4(),mView=m4();
const wheelBody=m4(),wheelRot=m4(),wheelLoc=m4(),wheelT1=m4(),wheelOut=m4();
function setCommon(prog){
  gl.useProgram(prog);
  gl.uniformMatrix4fv(U(prog,'uVP'),false,mVP);
  gl.uniform3f(U(prog,'uCamPos'),cam.x,cam.y,cam.z);
  gl.uniform3f(U(prog,'uLightDir'),LIGHT_DIR[0],LIGHT_DIR[1],LIGHT_DIR[2]);
  gl.uniform3f(U(prog,'uFogCol'),FOG_COL[0],FOG_COL[1],FOG_COL[2]);
  gl.uniform3f(U(prog,'uAmbSky'),AMB_SKY[0],AMB_SKY[1],AMB_SKY[2]);
  gl.uniform3f(U(prog,'uAmbGnd'),AMB_GND[0],AMB_GND[1],AMB_GND[2]);
  gl.uniform3f(U(prog,'uLightCol'),LIGHT_COL[0],LIGHT_COL[1],LIGHT_COL[2]);
  gl.uniform1f(U(prog,'uFogDensity'),FOG_DENSITY);
  gl.uniform1f(U(prog,'uTime'),G.time);
  if(prog===pSolid)gl.uniform1f(U(prog,'uAlpha'),1.0);
}
function drawMesh(prog,mesh,model){
  gl.uniformMatrix4fv(U(prog,'uModel'),false,model);
  bindMesh(prog,mesh);
  gl.drawElements(gl.TRIANGLES,mesh.ni,gl.UNSIGNED_SHORT,0);
}
function useQuadAttrib(prog){
  const loc=A(prog,'aP');
  gl.bindBuffer(gl.ARRAY_BUFFER,quadBuf);
  if(loc>=0){
    gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
    setAttribState(1<<loc);
  }else setAttribState(0);
}
function drawQuad(prog){useQuadAttrib(prog);gl.drawArrays(gl.TRIANGLES,0,6);}
function skyBasisFromView(mv){
  return {
    right:[mv[0],mv[4],mv[8]],
    up:[mv[1],mv[5],mv[9]],
    fwd:[-mv[2],-mv[6],-mv[10]]
  };
}
function render(dt){
  renderCalls++;
  const w=canvas.width,h=canvas.height;
  const city=activeCity();
  // ---- camera matrices ----
  const c=G.car;carWorld(c);
  const eye=[cam.x+cam.shakeX,cam.y+cam.shakeY,cam.z];
  const at=[cam.lx,cam.ly,cam.lz];
  const f2=roadFrame(c.z,frameA);
  const cr=Math.cos(cam.roll), sr=Math.sin(cam.roll);
  const up=[f2.ux*cr+f2.rx*sr, f2.uy*cr+f2.ry*sr, f2.uz*cr+f2.rz*sr];
  m4persp(mProj,cam.fov,w/h,0.6,700);
  m4look(mView,eye,at,up);
  m4mul(mVP,mProj,mView);

  buildGlows();

  // ================= scene =================
  gl.bindFramebuffer(gl.FRAMEBUFFER,postEnabled?sceneFBO.fbo:null);
  gl.viewport(0,0,w,h);
  gl.clearColor(FOG_COL[0],FOG_COL[1],FOG_COL[2],1);
  gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  gl.disable(gl.BLEND);
  gl.enable(gl.DEPTH_TEST);
  gl.depthMask(true);

  // road
  gl.useProgram(pRoad);
  setCommon(pRoad);
  gl.uniform1f(U(pRoad,'uWet'),OPT_NO_WET?0.0:clamp((city.wet||1)*lerp(1.0,0.55,G.atmoPhase||0),0,1));
  gl.uniform1f(U(pRoad,'uHalfW'),ROAD_HW);
  gl.uniform1f(U(pRoad,'uPud'),OPT_NO_PUD?0.0:1.0);
  gl.uniform1f(U(pRoad,'uAnalytic'),OPT_NO_ANALYTIC?0.0:1.0);
  m4compose(mModel,0,0,0,0,0,0,1);
  drawMesh(pRoad,roadMesh,mModel);
  if(window.__grabRoad){
    const g=window.__grabRoad;const buf=new Uint8Array(g.h*4);
    gl.bindFramebuffer(gl.FRAMEBUFFER,sceneFBO.fbo);
    gl.readPixels(g.x,0,1,g.h,gl.RGBA,gl.UNSIGNED_BYTE,buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER,(postEnabled&&sceneFBO)?sceneFBO.fbo:null);
    const rows=[];
    for(let i=0;i<g.h;i+=Math.max(1,g.h/28|0)){
      rows.push([g.h-1-i,buf[i*4],buf[i*4+1],buf[i*4+2]]);
    }
    window.__roadRows=rows;
  }

  // props (barriers, poles, tunnels, gantries)
  gl.useProgram(pSolid);
  setCommon(pSolid);
  gl.uniform3f(U(pSolid,'uTint'),1,1,1);
  gl.uniform1f(U(pSolid,'uEmis'),1.5);
  gl.uniform1f(U(pSolid,'uSpec'),0.20);
  gl.uniform1f(U(pSolid,'uRough'),36.0);
  gl.uniform1f(U(pSolid,'uRim'),0.30);
  drawMesh(pSolid,propsMesh,mModel);

  // buildings
  gl.useProgram(pBldg);
  setCommon(pBldg);
  gl.uniform1f(U(pBldg,'uTime'),G.time);
  drawMesh(pBldg,bldMesh,mModel);

  // neon signs
  gl.useProgram(pSolid);
  setCommon(pSolid);
  gl.uniform1f(U(pSolid,'uEmis'),1.9);
  gl.uniform1f(U(pSolid,'uSpec'),0.1);
  gl.uniform1f(U(pSolid,'uRough'),20.0);
  gl.uniform1f(U(pSolid,'uRim'),0.15);
  drawMesh(pSolid,signMesh,mModel);

  // traffic cars
  gl.useProgram(pSolid);
  setCommon(pSolid);
  gl.uniform1f(U(pSolid,'uEmis'),1.8);
  gl.uniform1f(U(pSolid,'uSpec'),0.35);
  gl.uniform1f(U(pSolid,'uRough'),50.0);
  gl.uniform1f(U(pSolid,'uRim'),0.40);
  const fr3={};
  for(const t of G.traffic){
    if(t.z<G.car.z-40||t.z>G.car.z+460)continue;
    roadFrame(t.z,fr3);
    const yaw=fr3.yaw;
    m4compose(mModel,fr3.cx+fr3.rx*t.lat,fr3.cy,fr3.cz+fr3.rz*t.lat,yaw,0,0,1);
    gl.uniform3f(U(pSolid,'uTint'),t.tint[0],t.tint[1],t.tint[2]);
    drawMesh(pSolid,t.type==='van'?vanMesh:trafficMesh,mModel);
  }

  // player car
  gl.useProgram(pSolid);
  setCommon(pSolid);
  gl.uniform1f(U(pSolid,'uEmis'),2.0);
  gl.uniform1f(U(pSolid,'uSpec'),0.95);
  gl.uniform1f(U(pSolid,'uRough'),120.0);
  gl.uniform1f(U(pSolid,'uRim'),0.42);
  gl.uniform3f(U(pSolid,'uTint'),1,1,1);
  const pc=G.car;
  m4compose(mModel,pc.wx,pc.wy,pc.wz,pc.yaw,pc.pitch,pc.roll,1);
  drawMesh(pSolid,carMesh,mModel);
  // wheels
  gl.uniform1f(U(pSolid,'uEmis'),1.6);
  gl.uniform1f(U(pSolid,'uSpec'),0.25);
  gl.uniform1f(U(pSolid,'uRough'),40.0);
  gl.uniform1f(U(pSolid,'uRim'),0.8);
  m4compose(wheelBody,pc.wx,pc.wy,pc.wz,pc.yaw,pc.pitch,pc.roll,1);
  const wheelPos=[[-0.93,0.365,1.42],[0.93,0.365,1.42],[-0.93,0.365,-1.42],[0.93,0.365,-1.42]];
  const cs=Math.cos(pc.wheelSpin),sn=Math.sin(pc.wheelSpin);
  wheelRot.fill(0);wheelRot[0]=1;wheelRot[5]=cs;wheelRot[6]=sn;wheelRot[9]=-sn;wheelRot[10]=cs;wheelRot[15]=1;
  for(let i=0;i<4;i++){
    const w=wheelPos[i];
    const steer=(i<2)?pc.steerAngle:0;
    const cyw=Math.cos(steer),syw=Math.sin(steer);
    // translate to wheel, yaw by steer, then spin about local X
    wheelLoc[0]=cyw;wheelLoc[1]=0;wheelLoc[2]=-syw;wheelLoc[3]=0;
    wheelLoc[4]=0;wheelLoc[5]=1;wheelLoc[6]=0;wheelLoc[7]=0;
    wheelLoc[8]=syw;wheelLoc[9]=0;wheelLoc[10]=cyw;wheelLoc[11]=0;
    wheelLoc[12]=w[0];wheelLoc[13]=w[1];wheelLoc[14]=w[2];wheelLoc[15]=1;
    m4mul(wheelT1,wheelBody,wheelLoc);
    m4mul(wheelOut,wheelT1,wheelRot);
    drawMesh(pSolid,wheelMesh,wheelOut);
  }

  // sky (after opaque geometry so early-Z rejects covered pixels; camera basis includes roll/pitch)
  const sb=skyBasisFromView(mView);
  gl.useProgram(pSky);
  gl.enable(gl.DEPTH_TEST);gl.depthMask(false);gl.depthFunc(gl.LEQUAL);
  gl.uniform3f(U(pSky,'uFwd'),sb.fwd[0],sb.fwd[1],sb.fwd[2]);
  gl.uniform3f(U(pSky,'uRight'),sb.right[0],sb.right[1],sb.right[2]);
  gl.uniform3f(U(pSky,'uUp'),sb.up[0],sb.up[1],sb.up[2]);
  gl.uniform3f(U(pSky,'uFogCol'),FOG_COL[0],FOG_COL[1],FOG_COL[2]);
  const ap=G.atmoPhase||0;
  gl.uniform3f(U(pSky,'uSkyGlow'),lerp(city.sky[0],ATMO_DAWN.sky[0],ap),lerp(city.sky[1],ATMO_DAWN.sky[1],ap),lerp(city.sky[2],ATMO_DAWN.sky[2],ap));
  gl.uniform3f(U(pSky,'uSkyGlow2'),lerp(city.sky2[0],ATMO_DAWN.sky2[0],ap),lerp(city.sky2[1],ATMO_DAWN.sky2[1],ap),lerp(city.sky2[2],ATMO_DAWN.sky2[2],ap));
  gl.uniform1f(U(pSky,'uTanFov'),Math.tan(cam.fov*0.5));
  gl.uniform1f(U(pSky,'uAspect'),w/h);
  gl.uniform1f(U(pSky,'uTime'),G.time);
  useQuadAttrib(pSky);
  gl.drawArrays(gl.TRIANGLES,0,6);
  gl.depthMask(true);

  // personal-best ghost: depth prepass then translucent colour pass, after the opaque cars
  if(G.ghostValid&&SAVE.showGhost&&G.state==='play'){
    const gf=roadFrame(G.ghostZ,fr3);
    const gYaw=gf.yaw-(G.ghostSlip||0), gRoll=G.ghostRoll||0;
    m4compose(mModel,gf.cx+gf.rx*G.ghostLat,gf.cy,gf.cz+gf.rz*G.ghostLat,gYaw,gf.pitch,gRoll,1);
    m4compose(wheelBody,gf.cx+gf.rx*G.ghostLat,gf.cy,gf.cz+gf.rz*G.ghostLat,gYaw,gf.pitch,gRoll,1);
    const wcs=Math.cos(G.runTime*22),wsn=Math.sin(G.runTime*22);
    wheelRot.fill(0);wheelRot[0]=1;wheelRot[5]=wcs;wheelRot[6]=wsn;wheelRot[9]=-wsn;wheelRot[10]=wcs;wheelRot[15]=1;
    const wheelPos=[[-0.93,0.365,1.42],[0.93,0.365,1.42],[-0.93,0.365,-1.42],[0.93,0.365,-1.42]];
    const wheelMats=[];
    for(let i=0;i<4;i++){
      const w=wheelPos[i], steer=(i<2)?G.car.steerAngle*0.5:0;
      const cyw=Math.cos(steer),syw=Math.sin(steer);
      const loc=m4();
      loc[0]=cyw;loc[1]=0;loc[2]=-syw;loc[3]=0;loc[4]=0;loc[5]=1;loc[6]=0;loc[7]=0;
      loc[8]=syw;loc[9]=0;loc[10]=cyw;loc[11]=0;loc[12]=w[0];loc[13]=w[1];loc[14]=w[2];loc[15]=1;
      const t1=m4();m4mul(t1,wheelBody,loc);
      const out=m4();m4mul(out,t1,wheelRot);
      wheelMats.push(out);
    }
    gl.useProgram(pSolid);
    gl.uniform3f(U(pSolid,'uTint'),0.35,0.80,1.0);
    gl.uniform1f(U(pSolid,'uEmis'),1.3);
    gl.uniform1f(U(pSolid,'uSpec'),0.2);
    gl.uniform1f(U(pSolid,'uRough'),40.0);
    gl.uniform1f(U(pSolid,'uRim'),0.4);
    gl.disable(gl.BLEND);gl.colorMask(false,false,false,false);gl.depthMask(true);gl.depthFunc(gl.LEQUAL);
    gl.uniform1f(U(pSolid,'uAlpha'),1.0);
    drawMesh(pSolid,carMesh,mModel);
    for(const wm of wheelMats)drawMesh(pSolid,wheelMesh,wm);
    gl.colorMask(true,true,true,true);gl.depthMask(false);gl.depthFunc(gl.EQUAL);
    gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1f(U(pSolid,'uAlpha'),0.32);
    drawMesh(pSolid,carMesh,mModel);
    for(const wm of wheelMats)drawMesh(pSolid,wheelMesh,wm);
    gl.disable(gl.BLEND);gl.depthFunc(gl.LEQUAL);gl.depthMask(true);
    gl.uniform1f(U(pSolid,'uAlpha'),1.0);
  }

  // ================= glow passes =================
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE,gl.ONE);
  gl.depthMask(false);
  /* bias ground glows toward the camera so they never clip through the road surface */
  gl.enable(gl.POLYGON_OFFSET_FILL);
  gl.polygonOffset(-2.0,-4.0);
  gl.useProgram(pGlow);
  gl.uniformMatrix4fv(U(pGlow,'uVP'),false,mVP);
  gl.uniform3f(U(pGlow,'uCamPos'),cam.x,cam.y,cam.z);
  gl.uniform3f(U(pGlow,'uFogCol'),FOG_COL[0],FOG_COL[1],FOG_COL[2]);
  gl.uniform1f(U(pGlow,'uFogDensity'),FOG_DENSITY);
  m4compose(mModel,0,0,0,0,0,0,1);
  gl.uniformMatrix4fv(U(pGlow,'uModel'),false,mModel);
  if(gStatic.mesh.ni>0&&!OPT_NO_GLOW){bindMesh(pGlow,gStatic.mesh);gl.drawElements(gl.TRIANGLES,gStatic.mesh.ni,gl.UNSIGNED_SHORT,0);}
  if(gAdd.mesh.ni>0&&!OPT_NO_GLOW){bindMesh(pGlow,gAdd.mesh);gl.drawElements(gl.TRIANGLES,gAdd.mesh.ni,gl.UNSIGNED_SHORT,0);}
  gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  if(gAlpha.mesh.ni>0){bindMesh(pGlow,gAlpha.mesh);gl.drawElements(gl.TRIANGLES,gAlpha.mesh.ni,gl.UNSIGNED_SHORT,0);}
  gl.disable(gl.POLYGON_OFFSET_FILL);
  gl.depthMask(true);
  gl.disable(gl.BLEND);

  // ================= post =================
  if(!postEnabled){
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
    gl.enable(gl.DEPTH_TEST);
    return;
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  gl.viewport(0,0,w,h);
  gl.disable(gl.DEPTH_TEST);
  if(SAVE.bloom){
    // bright pass
    gl.bindFramebuffer(gl.FRAMEBUFFER,bloomA.fbo);
    gl.viewport(0,0,bloomA.w,bloomA.h);
    gl.useProgram(pBright);
    gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,sceneFBO.tex);
    gl.uniform1i(U(pBright,'uTex'),0);
    gl.uniform1f(U(pBright,'uThresh'),0.70);
    drawQuad(pBright);
    // blur h
    gl.bindFramebuffer(gl.FRAMEBUFFER,bloomB.fbo);
    gl.viewport(0,0,bloomB.w,bloomB.h);
    gl.useProgram(pBlur);
    gl.bindTexture(gl.TEXTURE_2D,bloomA.tex);
    gl.uniform1i(U(pBlur,'uTex'),0);
    gl.uniform2f(U(pBlur,'uDir'),1.6/bloomA.w,0);
    drawQuad(pBlur);
    // blur v
    gl.bindFramebuffer(gl.FRAMEBUFFER,bloomA.fbo);
    gl.viewport(0,0,bloomA.w,bloomA.h);
    gl.bindTexture(gl.TEXTURE_2D,bloomB.tex);
    gl.uniform2f(U(pBlur,'uDir'),0,1.6/bloomA.h);
    drawQuad(pBlur);
  }
  // composite (uBloomAmt=0 skips the bloom sample in the shader)
  gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  gl.viewport(0,0,w,h);
  gl.useProgram(pPost);
  gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,sceneFBO.tex);
  gl.uniform1i(U(pPost,'uScene'),0);
  gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,bloomA.tex);
  gl.uniform1i(U(pPost,'uBloom'),1);
  gl.uniform2f(U(pPost,'uRes'),w,h);
  gl.uniform1f(U(pPost,'uTime'),G.time);
  gl.uniform1f(U(pPost,'uSpeed'),SAVE.reduceMotion?0:clamp(G.car.speed/MAXS,0,1));
  gl.uniform1f(U(pPost,'uBoost'),SAVE.reduceMotion?0:G.boostFlash);
  gl.uniform1f(U(pPost,'uFlash'),G.flash*(SAVE.reduceMotion?0.12:0.55));
  gl.uniform1f(U(pPost,'uGrain'),0.035);
  gl.uniform1f(U(pPost,'uVig'),0.62);
  gl.uniform1f(U(pPost,'uBloomAmt'),SAVE.bloom?0.50:0.0);
  drawQuad(pPost);
  gl.activeTexture(gl.TEXTURE0);
  gl.enable(gl.DEPTH_TEST);
}

