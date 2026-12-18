/* ---------- traffic ---------- */
let rngState=0x2f6e2b1;
function rnd(){rngState=(rngState+0x6D2B79F5)|0;let t=Math.imul(rngState^rngState>>>15,1|rngState);
  t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;}
const TRAFFIC_TINTS=[[0.55,0.09,0.11],[0.10,0.20,0.45],[0.55,0.56,0.60],[0.62,0.42,0.10],[0.12,0.36,0.28],[0.35,0.35,0.38],[0.62,0.55,0.18]];
const START_LANE=LANES[1];
function laneFree(z,lane,minGap){
  for(const t of G.traffic){
    if(Math.abs(t.latBase-lane)<0.6&&Math.abs(t.z-z)<minGap)return false;
  }
  return true;
}
function lanesInBand(z,half){
  const set=new Set();
  for(const t of G.traffic)if(Math.abs(t.z-z)<half)set.add(t.latBase);
  return set;
}
function spawnTraffic(initial){
  const c=G.car;
  const maxCars=Math.min(20,Math.round((7+Math.floor(G.dist/520))*(activeCity().traffic||1)));
  let attempts=0;
  while(G.traffic.length<maxCars&&attempts<400){
    attempts++;
    const z=initial?c.z+70+rnd()*300:c.z+180+rnd()*320;
    const lane=LANES[Math.floor(rnd()*LANES.length)];
    if(!laneFree(z,lane,24))continue;
    const band=lanesInBand(z,18);
    if(!band.has(lane)&&band.size>=3)continue;   // never fill all 4 lanes in a ~36 m band
    if(initial&&lane===START_LANE&&z<c.z+140)continue; // safe starting corridor
    if(world.boosts.some(B=>Math.abs(B.z-z)<8&&Math.abs(B.lat-lane)<1.5))continue; // keep strips readable
    const type=rnd()<0.28?'van':'car';
    G.traffic.push({
      z,lat:lane,speed:(type==='van'?0.84:1)*(20+rnd()*13+Math.min(8,G.dist/900)),
      tint:TRAFFIC_TINTS[Math.floor(rnd()*TRAFFIC_TINTS.length)],
      latBase:lane,passed:false,sway:rnd()*TAU,type
    });
  }
}
function updateTraffic(dt){
  const c=G.car,cars=G.traffic;
  // simple car-following: a faster car in the same lane slows to the leader
  for(let i=0;i<cars.length;i++){
    const t=cars[i];let leader=null,best=1e9;
    for(let j=0;j<cars.length;j++){
      if(i===j)continue;
      const o=cars[j];
      if(Math.abs(o.latBase-t.latBase)>0.6)continue;
      const dz=o.z-t.z;
      if(dz>0&&dz<best){best=dz;leader=o;}
    }
    if(leader&&best<18)t.speed=Math.min(t.speed,Math.max(10,leader.speed));
  }
  for(let i=0;i<cars.length;i++){
    const t=cars[i];
    t.z+=t.speed*dt;
    t.sway+=dt*0.6;
    t.lat=t.latBase+Math.sin(t.sway)*0.32;
    for(let j=0;j<cars.length;j++){
      if(i===j)continue;
      const o=cars[j];
      if(Math.abs(o.latBase-t.latBase)>0.6)continue;
      const dz=o.z-t.z;
      if(dz>0&&dz<6.5)t.z=o.z-6.5;
    }
  }
  for(let i=cars.length-1;i>=0;i--){
    const t=cars[i];
    if(t.z<c.z-70||t.z>c.z+700)cars.splice(i,1);
  }
  spawnTraffic(false);
}

