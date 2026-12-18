/* ---------- GL bootstrap ---------- */
const canvas=document.getElementById('gl');
const glOpts={antialias:!IS_TOUCH,alpha:false,depth:true,stencil:false,
               powerPreference:'high-performance',preserveDrawingBuffer:false,antialias:false,
               failIfMajorPerformanceCaveat:false};
let gl=canvas.getContext('webgl',glOpts)||canvas.getContext('experimental-webgl',glOpts);
const GL_OK=!!gl;
if(!gl){
  // No WebGL: show a readable message and keep the rest of the script inert
  // behind a no-op context instead of throwing on the first GL call.
  showFatal('WEBGL UNAVAILABLE','Enable hardware acceleration or use a WebGL-capable browser.');
  gl=new Proxy({},{get:(t,k)=>{
    if(k==='getShaderParameter'||k==='getProgramParameter')return ()=>true;
    if(k==='getShaderPrecisionFormat')return ()=>({precision:0});
    if(k==='getExtension')return ()=>null;
    if(k==='checkFramebufferStatus')return ()=>36053;
    if(k==='FRAMEBUFFER_COMPLETE')return 36053;
    if(k==='getUniformLocation')return ()=>null;
    if(k==='getAttribLocation')return ()=>-1;
    if(k==='getError')return ()=>0;
    if(k==='getParameter')return ()=>'';
    if(typeof k==='string'&&/^create/.test(k))return ()=>({});
    return ()=>{};
  }});
}
document.body.classList.toggle('touch',IS_TOUCH);
setTimeout(()=>{const th=document.getElementById('touchHint');if(th&&IS_TOUCH)th.style.display='inline';},0);
const EXT={
  float: gl.getExtension('EXT_color_buffer_float'),
  half: gl.getExtension('EXT_color_buffer_half_float'),
  deriv: gl.getExtension('OES_standard_derivatives'),
  uint: gl.getExtension('OES_element_index_uint')
};
const HIGHP = (gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER,gl.HIGH_FLOAT)||{}).precision>0;

gl.enable(gl.DEPTH_TEST);
gl.depthFunc(gl.LEQUAL);
gl.enable(gl.CULL_FACE);
gl.cullFace(gl.BACK);
gl.frontFace(gl.CCW);
gl.clearColor(0.008,0.012,0.03,1);

