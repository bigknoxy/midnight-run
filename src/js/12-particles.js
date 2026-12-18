/* ---------- particles ---------- */
function spawnParticle(x,y,z,vx,vy,vz,life,size,col,type){
  if(G.particles.length>620)return;
  G.particles.push({x,y,z,vx,vy,vz,life,max:life,size,col,type:type||'smoke',rot:Math.random()*TAU});
}
function updateParticles(dt){
  const ps=G.particles;
  for(let i=ps.length-1;i>=0;i--){
    const p=ps[i];
    p.life-=dt;
    if(p.life<=0){ps.splice(i,1);continue;}
    p.x+=p.vx*dt;p.y+=p.vy*dt;p.z+=p.vz*dt;
    p.rot+=dt*2.0;
    if(p.type==='smoke'){p.vy+=1.2*dt;p.vx*=1-1.4*dt;p.vz*=1-1.4*dt;p.size+=dt*3.4;}
    else if(p.type==='spark'){p.vy-=16*dt;p.vx*=1-2.2*dt;p.vz*=1-2.2*dt;p.size*=1-0.7*dt;}
    else if(p.type==='ember'){p.vy+=2.5*dt;p.vx*=1-1.6*dt;p.vz*=1-1.6*dt;p.size*=1-0.5*dt;}
  }
}

