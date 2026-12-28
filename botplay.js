// =====================================================================
//  Cast & Reel bots in the browser.
//  The bots are the balance simulator's own (tools/fishpool/harness/bots.js and brain.js, bundled by build.js):
//    Easy = "casual" (a sensible, simple angler), Medium = "gambler" (pushes its luck), Hard = "builder" (the strongest).
//  A bot plays its whole turn at once on the real table, and every step is kept. Then the steps are shown one by one
//  at a watchable pace, so the animations play and online guests see each move. The host's screen (or the one shared
//  screen) runs the bots; guests only watch.
// =====================================================================
(()=>{
const CR=window.CR;if(!CR||!CR.TL||typeof window.makeCRBots!=='function')return;
const STYLE={easy:'casual',medium:'gambler',hard:'builder'};
const SPEEDS=[['normal','Bots: normal',1],['fast','Bots: fast',.4],['instant','Bots: instant',0]];
let speed=(()=>{try{return localStorage.getItem('cr-botspeed')||'normal'}catch(e){return 'normal'}})();
const factor=()=>(SPEEDS.find(s=>s[0]===speed)||SPEEDS[0])[2];
const ctx={TL:CR.TL,rnd:Math.random,softErrors:[],turnIdx:[0,0,0,0],views:'off',bottomed:0,note(){}};
let frames=null,busy=false;
ctx.act=(name,arg)=>{const A=CR.TL.A;if(typeof A[name]!=='function')throw new Error('bot: no action '+name);A[name](arg);if(frames)frames.push({a:name,s:JSON.stringify(CR.TL.G)})};
const kit=window.makeCRBots(ctx);
const made={};
const botFor=(seat,lvl)=>made[seat+':'+lvl]||(made[seat+':'+lvl]=lvl==='medium'?kit.make.gambler():kit.make[STYLE[lvl]||'builder']());
// how long each kind of step stays on screen at normal speed (ms)
const PACE={castAt:900,flip:1150,play:700,lure:750,keep:850,sell:850,buy:750,gear:750,restock:800,end:450,snapNo:900,snapYes:900,skip:600,cut:700,schoolYes:800,schoolNo:500};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const netMode=()=>window.NET&&NET.mode;
function canRun(){const G=CR.TL.G;if(!G||G.over||busy||CR.view!=='play')return false;const p=G.players[G.cur];
 if(!p||!p.bot)return false;const m=netMode();return !m||m==='local'||m==='host'}
const push=final=>{if(netMode()==='host'&&NET.sync)NET.sync(!final)};   // steps go to everyone; only the finished turn is saved
async function runTurn(){
 busy=true;
 try{
  const TL=CR.TL,G0=TL.G,seat=G0.cur,turn0=G0.turnNo,lvl=G0.players[seat].bot,before=JSON.stringify(G0);
  if(factor())await sleep(700*factor()+300);   // let the turn ribbon show
  if(TL.G!==G0)return;   // someone started a new game meanwhile
  frames=[];ctx.softErrors=[];ctx.turnIdx[seat]++;
  try{botFor(seat,lvl).turn()}catch(e){console.error('bot',e)}
  // make sure the turn really ended, whatever the bot did
  let guard=0;
  while(TL.G.turnNo===turn0&&!TL.G.over&&guard++<25){const G=TL.G,T=G.T,ph=G.phase;
   try{
    if(T.trashing)ctx.act('trashCancel');else if(T.untangling!=null)ctx.act('untangleCancel');else if(T.scout)ctx.act('scoutKeep');else if(T.peek)ctx.act('peekKeep');
    else if(ph==='cast')ctx.act('skip');else if(ph==='fight')ctx.act(T.thief?'thief':'cut',0);else if(ph==='snap')ctx.act('snapNo');
    else if(ph==='landed')ctx.act(T.school!=null?'schoolNo':'keep');
    else if(ph==='shop'){if(T.owe>0){const c=TL.oweCodes();if(c.length)ctx.act('pay',c[0]);else T.owe=0}else ctx.act('end')}
   }catch(e){console.error('bot fallback',e)}}
  const steps=frames;frames=null;
  const fin=TL.G;
  // show it, step by step
  const f=factor();
  if(f){let shown=JSON.parse(before);
   for(const st of steps){if(CR.TL.G!==fin&&CR.TL.G!==shown)return;   // a new game or a reload took over
    shown=JSON.parse(st.s);CR.TL.G=shown;CR.render();push();await sleep((PACE[st.a]||450)*f)}
   if(CR.TL.G!==shown)return;
  }
  CR.TL.G=fin;CR.render();push(true);
 }finally{busy=false}
 setTimeout(kick,0);   // the next angler may be a bot too
}
function kick(){if(canRun())runTurn()}
// the speed switch beside Motion
function speedButton(){const nav=document.getElementById('nav');if(!nav||document.getElementById('botspeed'))return;
 const b=document.createElement('button');b.id='botspeed';b.type='button';
 const show=()=>{b.textContent=(SPEEDS.find(s=>s[0]===speed)||SPEEDS[0])[1]};show();
 b.onclick=()=>{const k=SPEEDS.findIndex(s=>s[0]===speed);speed=SPEEDS[(k+1)%SPEEDS.length][0];try{localStorage.setItem('cr-botspeed',speed)}catch(e){}show()};
 nav.appendChild(b)}
speedButton();
window.BOTS={kick,get busy(){return busy}};
kick();
})();
