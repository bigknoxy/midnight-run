/* ---------- device profile ---------- */
const IS_TOUCH=(('ontouchstart' in window)||navigator.maxTouchPoints>0||
                (window.matchMedia&&window.matchMedia('(pointer:coarse)').matches));
const DEBUG=(location.search.indexOf('debug')>=0);
const QS=(function(){try{return new URLSearchParams(location.search);}catch(e){return {get:()=>null};}})();
const OPT_NO_WET=(QS.get('wet')==='0');
let OPT_NO_PUD=(QS.get('pud')==='0');
const OPT_NO_GLOW=(QS.get('glow')==='0');
let OPT_NO_ANALYTIC=(QS.get('nrm')==='0');
const MAX_DPR=IS_TOUCH?1.5:1.75;

