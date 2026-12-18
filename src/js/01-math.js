/* ---------- tiny math ---------- */
const clamp=(v,a,b)=>v<a?a:(v>b?b:v);
const lerp=(a,b,t)=>a+(b-a)*t;
const smoothstep=(e0,e1,x)=>{const t=clamp((x-e0)/(e1-e0),0,1);return t*t*(3-2*t);};
const TAU=Math.PI*2;
function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
function hash1(n){let x=Math.sin(n*127.1)*43758.5453;return x-Math.floor(x);}
function vnoise(x){const i=Math.floor(x),f=x-i;const u=f*f*(3-2*f);return lerp(hash1(i),hash1(i+1),u);}

/* mat4 column-major */
function m4(){return new Float32Array(16);}
function m4mul(o,a,b){ // o = a*b
  const a00=a[0],a01=a[1],a02=a[2],a03=a[3],a10=a[4],a11=a[5],a12=a[6],a13=a[7],
        a20=a[8],a21=a[9],a22=a[10],a23=a[11],a30=a[12],a31=a[13],a32=a[14],a33=a[15];
  for(let i=0;i<4;i++){
    const b0=b[i*4],b1=b[i*4+1],b2=b[i*4+2],b3=b[i*4+3];
    o[i*4  ]=b0*a00+b1*a10+b2*a20+b3*a30;
    o[i*4+1]=b0*a01+b1*a11+b2*a21+b3*a31;
    o[i*4+2]=b0*a02+b1*a12+b2*a22+b3*a32;
    o[i*4+3]=b0*a03+b1*a13+b2*a23+b3*a33;
  }
  return o;
}
function m4persp(o,fovy,asp,n,f){const t=1/Math.tan(fovy/2);o[0]=t/asp;o[1]=0;o[2]=0;o[3]=0;o[4]=0;o[5]=t;o[6]=0;o[7]=0;o[8]=0;o[9]=0;o[10]=(f+n)/(n-f);o[11]=-1;o[12]=0;o[13]=0;o[14]=(2*f*n)/(n-f);o[15]=0;return o;}
function m4look(o,eye,ctr,up){
  let zx=eye[0]-ctr[0],zy=eye[1]-ctr[1],zz=eye[2]-ctr[2];
  let l=Math.hypot(zx,zy,zz)||1;zx/=l;zy/=l;zz/=l;
  let xx=up[1]*zz-up[2]*zy, xy=up[2]*zx-up[0]*zz, xz=up[0]*zy-up[1]*zx;
  l=Math.hypot(xx,xy,xz)||1;xx/=l;xy/=l;xz/=l;
  const yx=zy*xz-zz*xy, yy=zz*xx-zx*xz, yz=zx*xy-zy*xx;
  o[0]=xx;o[1]=yx;o[2]=zx;o[3]=0;
  o[4]=xy;o[5]=yy;o[6]=zy;o[7]=0;
  o[8]=xz;o[9]=yz;o[10]=zz;o[11]=0;
  o[12]=-(xx*eye[0]+xy*eye[1]+xz*eye[2]);
  o[13]=-(yx*eye[0]+yy*eye[1]+yz*eye[2]);
  o[14]=-(zx*eye[0]+zy*eye[1]+zz*eye[2]);
  o[15]=1;return o;
}
function m4compose(o,px,py,pz,yaw,pitch,roll,s){
  const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch),cr=Math.cos(roll),sr=Math.sin(roll);
  // R = Ry * Rx(pitch) * Rz(roll)
  const m00=cy*cr+sy*sp*sr, m01=cp*sr, m02=-sy*cr+cy*sp*sr;
  const m10=-cy*sr+sy*sp*cr, m11=cp*cr, m12=sy*sr+cy*sp*cr;
  const m20=sy*cp, m21=-sp, m22=cy*cp;
  o[0]=m00*s;o[1]=m01*s;o[2]=m02*s;o[3]=0;
  o[4]=m10*s;o[5]=m11*s;o[6]=m12*s;o[7]=0;
  o[8]=m20*s;o[9]=m21*s;o[10]=m22*s;o[11]=0;
  o[12]=px;o[13]=py;o[14]=pz;o[15]=1;return o;
}
