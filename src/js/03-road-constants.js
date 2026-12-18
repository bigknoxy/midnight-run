/* ---------- road shape constants (shared with the GLSL) ---------- */
const RX1=86,RX2=34,RX3=11.5,RP1=760,RP2=247,RP3=93;
const RY1=4.6,RY2=2.2,RQ1=437,RQ2=133;
const glslNum=v=>{const t=String(v);if(/[eE]/.test(t)){let s=Number(v).toFixed(8).replace(/0+$/,'');if(s.endsWith('.'))s+='0';return s;}return t.indexOf('.')>=0?t:t+'.0';};

