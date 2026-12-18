/* ============================================================
   GAME STATE
   ============================================================ */
const MAXS=78, BOOSTMAX=101;
const G={
  state:'menu',            // menu | play | crash
  paused:false,
  time:0, lastT:0,
  dist:0, score:0, bonus:0, best:0, bestScore:0, distScore:0,
  combo:0, comboTimer:0, topSpeed:0,
  flash:0, shake:0, boostFlash:0, muted:false, musicOn:true,
  camMode:0, dailyMode:false, daily:'', runTime:0, atmoPhase:0, qualAt:0, boostAcc:0,
  runStats:{nearMisses:0,boostTime:0},
  trace:[], traceAcc:0, ghostValid:false, ghostZ:0, ghostLat:0, ghostIdx:0,
  car:{z:0,lat:0,speed:0,latVel:0,steer:0,boost:100,boosting:false,slip:0,roll:0,pitch:0,bob:0,wheelSpin:0,steerAngle:0,latPrev:0},
  traffic:[], particles:[], fps:60, frames:0, fpsT:0
};
try{
}catch(e){}

