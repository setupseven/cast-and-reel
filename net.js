// =====================================================================
//  Cast & Reel online play.
//  One player HOSTS: their browser runs the game. Everyone else JOINS with the 4-letter code:
//  their taps go to the host, and the host sends the table back to everyone after each move.
//  An OVERSEER joins the same way but only watches, and sees every hand and deck.
//  Phones and computers talk directly (WebRTC through PeerJS); no accounts, no server of our own.
//  The game itself (rules, cards, screens) is untouched: it reaches us through window.CR.
// =====================================================================
(()=>{
const CR=window.CR;if(!CR)return;
const PREFIX='castandreel-v1-',LS='castreel-net',MAXP=4;
// How phones find each other directly. When a network blocks that, the relay below takes over.
// ?relay in the address makes a guest use the relay from the start (for testing).
const ICE={iceServers:[{urls:['stun:stun.l.google.com:19302','stun:stun1.l.google.com:19302']}]};
const FORCE_RELAY=/[?&]relay\b/.test(location.search);
const PEEROPT={debug:0,config:ICE};
const LETTERS='ABCDEFGHJKLMNPQRSTUVWXYZ';
const esc=CR.esc;
const N={mode:null,role:'player',code:'',name:'',peer:null,conn:null,seats:[],watchers:0,lobby:null,msg:'',retry:null,lastTurn:null,ovOpen:{}};
// mode: null = online menu, 'local' = one shared screen, 'host', 'client'
// host seats: {name, host:true} or {name, conn|null}; host conns: Map conn -> {seat|-1}
const conns=new Map();
// overseer: remember which players' sections are open between updates
document.addEventListener('toggle',e=>{const d=e.target;if(d.dataset&&d.dataset.ov!=null)N.ovOpen[d.dataset.ov]=d.open},true);
document.head.insertAdjacentHTML('beforeend',`<style>
.net-menu{max-width:760px;margin:0 auto}.net-menu input{width:100%;max-width:320px;margin-top:4px}
.net-ways{display:grid;gap:12px;margin-top:14px}.net-ways .box{background:transparent}.net-ways h3{margin-bottom:4px}
.net-invite{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;max-width:520px;padding:10px 14px}
.net-code{display:block;font-family:Rubik,sans-serif;font-size:34px;letter-spacing:.18em;line-height:1}
.net-dot{display:inline-block;width:10px;height:10px;border-radius:50%;background:#9aa;vertical-align:middle}.net-dot.on{background:var(--reel)}
#net-bar{position:fixed;left:50%;bottom:10px;transform:translateX(-50%);z-index:50;display:flex;gap:10px;align-items:center;max-width:calc(100vw - 16px);
 background:var(--water);color:#e8f1ee;border-radius:999px;padding:6px 6px 6px 14px;font-size:13px;box-shadow:0 4px 18px rgba(0,0,0,.25)}
#net-bar button{min-height:32px;background:transparent;color:#e8f1ee;border-color:#e8f1ee55}
body:has(#net-bar) main{padding-bottom:70px}
.net-over details{border-top:1px solid var(--line);padding:6px 0}.net-over summary{cursor:pointer;min-height:32px}
</style>`);

// this tab's session lives in sessionStorage (two tabs never clash); your name and the host's last game live in localStorage
const load=()=>{try{return JSON.parse(sessionStorage.getItem(LS)||'null')||{}}catch(e){return {}}};
const lsGet=k=>{try{return JSON.parse(localStorage.getItem(k)||'null')}catch(e){return null}};
const lsSet=(k,v)=>{try{v==null?localStorage.removeItem(k):localStorage.setItem(k,JSON.stringify(v))}catch(e){}};
const save=()=>{try{const d={name:N.name,lastCode:N.code};
 if(N.mode==='host')Object.assign(d,{mode:'host',code:N.code,role:N.role,seats:N.seats.map(s=>({name:s.name,host:!!s.host,bot:s.bot||null})),G:CR.G,biome:CR.setupBiome,opts:CR.setupOpts});
 if(N.mode==='client')Object.assign(d,{mode:'client',code:N.code,role:N.role});
 sessionStorage.setItem(LS,JSON.stringify(d));lsSet(LS+'-name',N.name);if(d.mode==='host')lsSet(LS+'-hosted',{...d,at:Date.now()})}catch(e){}};
const cleanName=s=>String(s||'').replace(/[\u0000-\u001f]/g,'').trim().slice(0,20);
const newCode=()=>Array.from({length:4},()=>LETTERS[Math.floor(Math.random()*LETTERS.length)]).join('');
const inviteLink=()=>location.origin+location.pathname+'#join='+N.code;
const rerender=()=>{CR.render();bar()};

// ---------------------------------------------------------------- screens
function screen(){
 if(CR.view!=='play')return null;
 if(N.mode===null)return menuView();
 if(N.mode==='client'&&!CR.G)return waitView();
 return null;   // the normal game screens (setup for the host, the table for everyone)
}
function menuView(){
 const code=(location.hash.match(/join=([A-Za-z]{4})/)||[])[1]||'';
 return `<div class="box net-menu">
  <h2 style="font-size:32px;margin-bottom:6px">Play Cast &amp; Reel</h2>
  <p class="muted">Play together on your own phones or computers, from anywhere. One angler hosts; the others join with the code.</p>
  <label class="small"><b>Your name</b><br><input id="net-name" maxlength="20" value="${esc(N.name)}" autocomplete="nickname"></label>
  <div class="net-ways">
   <div class="box"><h3>Host a game</h3><p class="small muted">You pick the biome and start the game. Keep this page open while you play.</p>
    <div class="row"><button class="pri" data-a="net-host">Host and play</button><button data-a="net-hostwatch">Host and watch</button></div>${resumeHTML()}</div>
   <div class="box"><h3>Join a game</h3><p class="small muted">Type the code the host gives you.</p>
    <div class="row"><input id="net-code" maxlength="4" placeholder="CODE" value="${esc(code)}" style="width:7em;text-transform:uppercase;letter-spacing:.15em" autocapitalize="characters"><button class="pri" data-a="net-join">Join</button><button data-a="net-watch">Watch as overseer</button></div>
    <p class="small muted" style="margin:6px 0 0">The overseer sees every hand and deck but can't play.</p></div>
   <div class="box"><h3>One screen</h3><p class="small muted">Pass one phone or computer around the table.</p>
    <div class="row"><button data-a="net-local">Play on this screen</button></div></div>
  </div>
  ${N.msg?`<div class="note">${esc(N.msg)}</div>`:''}</div>`;
}
function waitView(){
 const L=N.lobby;
 return `<div class="box"><h2 style="font-size:28px;margin-bottom:6px">Game ${esc(N.code)}</h2>
  ${!L?`<p>${esc(N.msg||'Connecting to the host…')}</p>`:`<p>${N.role==='watch'?'You are the overseer: you will see every hand and deck.':'You are in. Waiting for the host to start.'}</p>
  <p class="small muted">Biome: <b>${esc((CR.BDEFS[L.biome]||{}).name||'')}</b></p>
  <h3 style="margin:10px 0 6px">Anglers</h3>${L.seats.map((s,i)=>`<div>${dot(s.online)} ${esc(s.name)}${i===L.you?' (you)':''}${s.host?' · host':''}${s.bot?' · '+esc(s.bot)+' bot':''}</div>`).join('')}
  ${L.watchers?`<p class="small muted">${L.watchers} watching</p>`:''}`}
  ${N.msg&&L?`<div class="note">${esc(N.msg)}</div>`:''}
  <div class="row" style="margin-top:12px"><button data-a="net-leave">Leave</button></div></div>`;
}
function resumeHTML(){const h=lsGet(LS+'-hosted');if(!h||!h.code)return '';const G=h.G;
 return `<div class="row" style="margin-top:8px"><button data-a="net-resume">Resume game ${esc(h.code)}</button><span class="small muted">${G?(G.over?'finished':'round '+G.round+' of '+G.rounds):'not started'} · ${(h.seats||[]).map(s=>esc(s.name)).join(', ')}</span></div>`}
const dot=on=>`<span class="net-dot${on?' on':''}" title="${on?'online':'offline'}"></span>`;
// host's setup screen: the seats replace the name boxes
function seatsHTML(){
 return `<div class="net-invite box"><div><span class="small muted">Game code</span><b class="net-code">${esc(N.code)}</b></div>
   <div class="row"><button data-a="net-copy">${navigator.share?'Share invite':'Copy invite link'}</button><span id="net-copied" class="small muted"></span></div></div>
  <div style="margin:8px 0">${N.seats.map((s,k)=>`<div class="row" style="gap:6px;min-height:36px">${dot(s.host||!!s.conn||!!s.bot)} <b>${esc(s.name)}</b>${s.bot?' <span class="botbadge">'+esc(s.bot)+' bot</span>':''}${s.host?' <span class="small muted">(you, host)</span>':`<button class="btnsm" data-a="net-kick" data-i="${k}">Remove</button>`}</div>`).join('')||'<p class="muted">No anglers yet. Send the code.</p>'}
  <div class="row" style="gap:6px;margin:4px 0 6px"><span class="small"><b>Add a bot:</b></span>${['easy','medium','hard'].map(l=>`<button class="btnsm" data-a="net-addbot" data-i="${l}" ${N.seats.length>=MAXP?'disabled':''}>${l[0].toUpperCase()+l.slice(1)}</button>`).join('')}</div>
  <p class="small muted">${N.seats.length} of ${MAXP} anglers${N.watchers?` · ${N.watchers} watching`:''}${N.role==='watch'?' · you are watching as overseer':''}. Turn order follows this list.</p></div>`;
}
// overseer: every angler's hand, deck, discard, gear and trophy pile
function extra(){
 const G=CR.G;if(!G||CR.ME!==-1)return '';
 const mini=ids=>`<div class="cards">${ids.map(id=>CR.cardHTML(CR.DEF[id]||CR.GDEF[id]||CR.FDEF[id],{mini:true,nocost:true})).join('')||'<span class="small muted">none</span>'}</div>`;
 return `<div class="box net-over"><h3>Overseer: everyone's cards</h3>${G.players.map((p,i)=>`<details data-ov="${i}" ${(N.ovOpen[i]??i===G.cur)?'open':''}><summary><b>${esc(p.name)}</b>${i===G.cur?' · their turn':''} · ${CR.vpOf(p)} VP so far · Line ${CR.lineOf(p)} · deck ${p.deck.length} · discard ${p.discard.length}</summary>
   <p class="small"><b>Hand</b></p>${mini(p.hand)}
   <p class="small"><b>Deck</b>, top card first</p>${mini(p.deck.slice().reverse())}
   <p class="small"><b>Discard pile</b></p>${mini(p.discard)}
   <p class="small"><b>Gear:</b> ${CR.gearList(p).map(g=>esc(g.name)).join(', ')}</p>
   <p class="small"><b>Trophy pile:</b> ${p.pile.map(id=>esc(CR.VPCARD(id).name)+' '+CR.VPCARD(id).vp).join(', ')||'empty'}</p></details>`).join('')}</div>`;
}
// small status pill, always on screen while online
function bar(){
 let el=document.getElementById('net-bar');
 if(N.mode!=='host'&&N.mode!=='client'){if(el)el.remove();return}
 if(!el){el=document.createElement('div');el.id='net-bar';document.body.appendChild(el);el.addEventListener('click',e=>{const b=e.target.closest('[data-a]');if(b)click(b.dataset.a,b.dataset.i)})}
 const G=CR.G,online=N.mode==='host'?N.seats.filter(s=>s.host||s.conn).length:(N.lobby?N.lobby.seats.filter(s=>s.online).length:0);
 const hostUp=N.mode==='host'&&((N.peer&&N.peer.open&&!N.peer.disconnected)||(N.relays||[]).some(c=>c.connected));
 const who=N.mode==='client'&&!N.conn?'reconnecting…':N.mode==='host'?(hostUp?'hosting':'connecting…'):'connected'+(N.via==='relay'?' (relay)':'');
 const turn=G&&!G.over?(CR.ME===G.cur?' · <b>your turn</b>':` · ${esc(G.players[G.cur].name)}'s turn`):'';
 el.innerHTML=`<span>${dot(N.mode==='host'?hostUp:!!N.conn)} Game <b>${esc(N.code)}</b> · ${who} · ${online} online${CR.ME===-1?' · overseer':''}${turn}</span><button class="btnsm" data-a="net-leave">Leave</button>`;
 document.title=(G&&!G.over&&CR.ME===G.cur?'🎣 Your turn · ':'')+'Cast & Reel';
}

// ---------------------------------------------------------------- clicks
// returns true when online play handled the click (the game must not run it)
function click(a,i){
 if(a.startsWith('net-'))return netAction(a,i),true;
 if(N.mode===null||N.mode==='local')return false;
 const isGame=a==='start'||(typeof CR.A[a]==='function');
 if(!isGame)return false;   // printing, copying the CSV and other things on this screen only
 if(N.mode==='client'){if(a!=='newgame')send({t:'act',a,i});return true}
 // host
 if(a==='start'){startGame();return true}
 if(a==='addp'||a==='rmp')return true;
 if(!CR.G){setTimeout(()=>{broadcast();save()},0);return false}   // biome and option picks: run them here, then tell everyone
 if(a==='newgame'){CR.A.newgame();rerender();broadcast();save();return true}
 if(CR.ME!==CR.G.cur)return true;   // not the host's turn
 setTimeout(()=>{broadcast();save()},0);return false;   // the game runs it and re-renders, then everyone gets the table
}
function netAction(a,i){
 const nm=document.getElementById('net-name'),cd=document.getElementById('net-code');
 if(nm)N.name=cleanName(nm.value);
 const needName=()=>{if(N.name)return false;N.msg='Type your name first.';rerender();return true};
 if(a==='net-host'||a==='net-hostwatch'){if(needName())return;host(a==='net-hostwatch'?'watch':'player')}
 else if(a==='net-join'||a==='net-watch'){if(needName())return;const c=(cd?.value||'').toUpperCase().replace(/[^A-Z]/g,'');if(c.length!==4){N.msg='The code has 4 letters.';rerender();return}join(c,a==='net-watch'?'watch':'player')}
 else if(a==='net-resume'){const h=lsGet(LS+'-hosted');if(!h)return;N.code=h.code;N.role=h.role||'player';N.seats=(h.seats||[]).map(s=>({name:s.name,host:s.host,bot:s.bot||null}));CR.G=h.G||null;if(h.biome)CR.setupBiome=h.biome;if(h.opts)CR.setupOpts=h.opts;host(N.role,true)}
 else if(a==='net-local'){N.mode='local';CR.ME=null;rerender()}
 else if(a==='net-leave'){if(N.mode==='host'&&CR.G&&!CR.G.over&&!confirm('Leave this game? It ends for everyone.'))return;leave()}
 else if(a==='net-copy'){const link=inviteLink(),out=document.getElementById('net-copied');
  if(navigator.share)navigator.share({title:'Cast & Reel',text:`Join my Cast & Reel game: code ${N.code}`,url:link}).catch(()=>{});
  else navigator.clipboard?.writeText(link).then(()=>{if(out)out.textContent='Copied.'},()=>{if(out)out.textContent=link})}
 else if(a==='net-addbot'&&N.mode==='host'&&!CR.G&&N.seats.length<MAXP&&['easy','medium','hard'].includes(i)){
  const used=N.seats.map(s=>s.name),nm=CR.BOT_NAMES.find(n=>!used.includes(n))||'Bot '+(N.seats.length+1);N.seats.push({name:nm,bot:i});rerender();broadcast();save()}
 else if(a==='net-kick'&&N.mode==='host'){const s=N.seats[+i];if(!s||s.host)return;if(s.conn){send({t:'kicked'},s.conn);s.conn.close()}N.seats.splice(+i,1);reseat();rerender();broadcast();save()}
}

// ---------------------------------------------------------------- host
function host(role,resume){
 N.mode='host';N.role=role;N.msg='';
 if(!resume){N.code=newCode();N.seats=role==='player'?[{name:N.name,host:true}]:[];CR.G=null}
 CR.ME=myHostSeat();
 openHostPeer(resume);hostRelay();rerender();save();
}
const myHostSeat=()=>{const k=N.seats.findIndex(s=>s.host);return k<0?-1:k};
function openHostPeer(resume,tries=0){
 if(N.peer)try{N.peer.destroy()}catch(e){}N.peer=null;
 if(typeof Peer==='undefined')return;
 const peer=new Peer(PREFIX+N.code,PEEROPT);N.peer=peer;
 peer.on('open',()=>{N.msg='';rerender()});
 peer.on('connection',conn=>{conn.on('data',m=>hostMsg(conn,m));conn.on('close',()=>dropConn(conn));conn.on('error',()=>dropConn(conn))});
 peer.on('disconnected',()=>{bar();setTimeout(()=>{if(N.peer===peer&&!peer.destroyed)try{peer.reconnect()}catch(e){}},2000)});
 peer.on('error',e=>{
  if(e.type==='unavailable-id'){
   if(resume&&tries<20){N.msg='Getting the game code back…';bar();setTimeout(()=>{if(N.mode==='host')openHostPeer(true,tries+1)},3000)}   // the old page's connection takes a moment to expire
   else{N.code=newCode();openHostPeer(false);hostRelay();save()}
  }else if(e.type==='network'||e.type==='server-error'||e.type==='socket-error'){N.msg='Lost the connection. Trying again…';bar();setTimeout(()=>{if(N.peer===peer&&N.mode==='host')openHostPeer(true)},4000)}
  rerender();
 });
}
function hostMsg(conn,m){
 if(!m||typeof m!=='object')return;
 const cv=conns.get(conn);if(cv)cv.heard=Date.now();
 if(m.t==='ping'){if(cv&&m.seq!==N.seq)sendSync(conn,cv);else send({t:'pong'},conn);return}
 if(m.t==='hello'){
  const name=cleanName(m.name)||'Angler',G=CR.G;
  if(m.role==='watch'){conns.set(conn,{seat:-1,heard:Date.now()});N.watchers=countWatchers()}
  else{
   let k=N.seats.findIndex(s=>!s.host&&!s.bot&&s.name.toLowerCase()===name.toLowerCase());
if(k<0&&N.seats.some(s=>s.bot&&s.name.toLowerCase()===name.toLowerCase())){send({t:'reject',why:`A bot is called ${name} in that game. Pick another name.`},conn);return}
   // the same name coming back (a reload, a new tab, a dropped phone) takes over its seat; the old link is closed
   if(k>=0&&N.seats[k].conn&&N.seats[k].conn!==conn){const old=N.seats[k].conn;N.seats[k].conn=null;conns.delete(old);try{old.close()}catch(e){}}
   if(k<0){
    if(G&&!G.over){send({t:'reject',why:'That game has already started. Join with the same name you started with, or watch as overseer.'},conn);return}
    if(N.seats.length>=MAXP){send({t:'reject',why:'That game already has 4 anglers. You can watch as overseer.'},conn);return}
    N.seats.push({name});k=N.seats.length-1;
   }
   N.seats[k].conn=conn;conns.set(conn,{seat:k,heard:Date.now()});
  }
  rerender();broadcast();save();return;
 }
 if(m.t==='act'){
  const me=conns.get(conn),G=CR.G;if(!me||me.seat<0||!G||G.over||me.seat!==G.cur)return;
  const a=String(m.a||''),i=m.i==null?'':String(m.i).slice(0,12);
  if(a==='newgame'||!Object.prototype.hasOwnProperty.call(CR.A,a)||typeof CR.A[a]!=='function')return;
  const n=Number(i);
  try{CR.A[a](i!==''&&!isNaN(n)?n:i)}catch(e){console.error(e)}
  rerender();broadcast();save();
 }
}
function dropConn(conn){const me=conns.get(conn);conns.delete(conn);
 if(me&&me.seat>=0&&N.seats[me.seat]&&N.seats[me.seat].conn===conn)N.seats[me.seat].conn=null;
 N.watchers=countWatchers();rerender();broadcast()}
const countWatchers=()=>[...conns.values()].filter(c=>c.seat===-1).length;
function reseat(){conns.forEach((v,c)=>{if(v.seat>=0)v.seat=N.seats.findIndex(s=>s.conn===c)});CR.ME=myHostSeat()}
function startGame(){
 if(!N.seats.length)return;
 CR.newGame(N.seats.map(s=>s.name),{biome:CR.setupBiome,...CR.setupOpts});
 N.seats.forEach((s,k)=>{if(s.bot)CR.G.players[k].bot=s.bot});
 CR.ME=myHostSeat();rerender();broadcast();save();
}
function broadcast(){
 if(N.mode!=='host')return;
 const seats=N.seats.map(s=>({name:s.name,host:!!s.host,bot:s.bot||null,online:!!(s.host||s.conn||s.bot)}));
 N.seq=Math.max((N.seq||0)+1,Date.now());   // keeps rising even after the host reloads
 const base={t:'sync',seq:N.seq,code:N.code,G:CR.G,seats,watchers:N.watchers,biome:CR.setupBiome};
 conns.forEach((v,c)=>{if(c.open)send({...base,you:v.seat},c)});
 bar();
}
function sendSync(c,v){const seats=N.seats.map(s=>({name:s.name,host:!!s.host,bot:s.bot||null,online:!!(s.host||s.conn||s.bot)}));
 send({t:'sync',seq:N.seq||0,code:N.code,G:CR.G,seats,watchers:N.watchers,biome:CR.setupBiome,you:v.seat},c)}
const send=(m,c=N.conn)=>{try{if(c&&c.open)c.send(m)}catch(e){console.error(e)}};

// ---------------------------------------------------------------- relay: the backup route
// When phones can't link directly (mobile data and some Wi-Fi block it), messages go through a free public
// MQTT message server over a normal secure web connection. The host listens on both routes all the time.
const BROKERS=['wss://broker.emqx.io:8084/mqtt','wss://broker.hivemq.com:8884/mqtt'];
const RTOPIC=()=>'castandreel/v1/'+N.code;
const rid=()=>Math.random().toString(36).slice(2,12);
const hasRelay=()=>typeof mqtt!=='undefined';
// a relay link looks like a PeerJS connection to the rest of this file: open, send, close, on('data'|'close')
function vconn(sendFn){const h={};const c={open:true,relay:true,
 send:m=>{if(c.open)sendFn(m)},close:()=>{if(!c.open)return;c.open=false;(h.close||[]).forEach(f=>f())},
 on:(ev,f)=>{(h[ev]=h[ev]||[]).push(f);return c},emit:(ev,x)=>(h[ev]||[]).forEach(f=>f(x))};return c}
function stopRelay(){(N.relays||[]).forEach(c=>{try{c.end(true)}catch(e){}});N.relays=[];if(N.rconns)N.rconns.forEach(v=>v.close());N.rconns=new Map()}
const parse=buf=>{try{return JSON.parse(buf.toString())}catch(e){return null}};
function hostRelay(){
 stopRelay();if(!hasRelay())return;
 const topic=RTOPIC();
 N.relays=BROKERS.map(url=>{const c=mqtt.connect(url,{connectTimeout:10000,reconnectPeriod:3000,clientId:'crh_'+rid()});
  c.on('connect',()=>{c.subscribe(topic+'/h',{qos:1});bar()});c.on('error',()=>{});c.on('close',()=>bar());
  c.on('message',(t,buf)=>{const x=parse(buf);if(!x||typeof x.from!=='string'||x.from.length>20||!x.m)return;
   const key=url+'|'+x.from;let vc=N.rconns.get(key);
   if(!vc||!vc.open){if(x.m.t!=='hello'){c.publish(topic+'/c/'+x.from,JSON.stringify({t:'who'}),{qos:1});return}   // a link starts with hello: someone we don't know yet (say, after this page reloaded) is asked to say it
    vc=vconn(m=>c.publish(topic+'/c/'+x.from,JSON.stringify(m),{qos:1}));N.rconns.set(key,vc);
    vc.on('data',m=>hostMsg(vc,m));vc.on('close',()=>{if(N.rconns.get(key)===vc)N.rconns.delete(key);dropConn(vc)})}
   vc.emit('data',x.m)});
  return c});
}
function clientRelay(){
 if(!hasRelay()){N.msg='Can\'t reach the host from this network.';rerender();return}
 stopRelay();N.via='relay';
 const me=N.rid||(N.rid=rid()),topic=RTOPIC();let k=N.broker||0;
 const tryBroker=()=>{
  const url=BROKERS[k],c=mqtt.connect(url,{connectTimeout:8000,reconnectPeriod:0,clientId:'crc_'+rid()});N.relays=[c];let ok=false;
  c.on('error',()=>{});
  c.on('connect',()=>{ok=true;N.broker=k;c.subscribe(topic+'/c/'+me,{qos:1},()=>{
   const vc=vconn(m=>c.publish(topic+'/h',JSON.stringify({from:me,m}),{qos:1}));
   vc.on('data',m=>{N.heard=Date.now();if(m&&m.t==='pong')return;clientMsg(m)});
   c.on('message',(t,buf)=>{const m=parse(buf);if(m)vc.emit('data',m)});
   N.conn=vc;N.heard=Date.now();send({t:'hello',name:N.name,role:N.role});rerender()})});
  c.on('close',()=>{if(N.relays[0]!==c||N.mode!=='client')return;
   if(!ok){try{c.end(true)}catch(e){}k=(k+1)%BROKERS.length;setTimeout(()=>{if(N.mode==='client'&&N.relays[0]===c)tryBroker()},1500)}
   else{if(N.conn&&N.conn.relay){N.conn.close();N.conn=null}try{c.end(true)}catch(e){}N.relays=[];setTimeout(()=>{if(N.mode==='client'&&!N.conn)connect()},2000)}});
 };
 tryBroker();
}

// ---------------------------------------------------------------- client
function join(code,role){
 N.mode='client';N.role=role;N.code=code;N.lobby=null;N.msg='';N.tries=0;CR.G=null;CR.ME=role==='watch'?-1:null;
 if(N.peer)try{N.peer.destroy()}catch(e){}N.peer=null;
 N.msg='Reaching the game server…';rerender();save();
 if(FORCE_RELAY)N.via='relay';
 if(N.via==='relay'||typeof Peer==='undefined'){clientRelay();return}
 const peer=new Peer(PEEROPT);N.peer=peer;
 const openTimer=setTimeout(()=>{if(N.peer===peer&&!peer.open&&!N.conn)clientRelay()},10000);   // no direct route to the server: use the relay
 peer.on('open',()=>{clearTimeout(openTimer);if(N.via!=='relay')connect()});
 peer.on('error',e=>{
  if(N.via==='relay')return;
  if(e.type==='peer-unavailable'){clientRelay()}   // the host may only be on the relay
  else if(e.type==='network'||e.type==='server-error'||e.type==='socket-error'){if(!N.conn)clientRelay()}
 });
 peer.on('disconnected',()=>{setTimeout(()=>{if(N.peer===peer&&!peer.destroyed)try{peer.reconnect()}catch(e){}},2000)});
}
function retryLater(){clearTimeout(N.retry);N.retry=setTimeout(()=>{if(N.mode==='client'&&!N.conn)connect()},3000)}
function connect(){
 N.tries=(N.tries||0)+1;
 if(!N.lobby)N.msg=N.tries<4?'Connecting to the host…':`Still trying to reach game ${N.code}. Is the host's page open, with the screen on?`;
 rerender();
 if(N.via==='relay'||!N.peer||N.peer.destroyed||!N.peer.open){clientRelay();return}
 if(N.pending)try{N.pending.close()}catch(e){}
 const conn=N.peer.connect(PREFIX+N.code,{reliable:true});N.pending=conn;
 const timer=setTimeout(()=>{if(!conn.open&&N.pending===conn){try{conn.close()}catch(e){}N.pending=null;clientRelay()}},8000);   // no direct link: use the relay
 conn.on('open',()=>{clearTimeout(timer);N.pending=null;N.conn=conn;N.via='direct';N.heard=Date.now();send({t:'hello',name:N.name,role:N.role});rerender()});
 conn.on('data',m=>{N.heard=Date.now();if(m&&m.t==='pong')return;clientMsg(m)});
 conn.on('close',()=>{if(N.conn===conn){N.conn=null;N.msg='The host went offline. Waiting for them to come back…';rerender();retryLater()}});
}
function clientMsg(m){
 if(!m||typeof m!=='object')return;
 if(m.t==='reject'){const why=m.why||'The host said no.',c=N.code;leave(true);N.code=c;N.msg=why;rerender();return}
 if(m.t==='who'){send({t:'hello',name:N.name,role:N.role});return}
 if(m.t==='kicked'){leave(true);N.msg='The host removed you from the game.';rerender();return}
 if(m.t==='sync'){
  if(typeof m.seq==='number'&&N.seq!=null&&m.seq<N.seq&&m.seq!==0&&N.lastCode===m.code)return;   // an older update arriving late
  N.seq=m.seq;N.lastCode=m.code;
  N.lobby=m;N.tries=0;CR.G=m.G||null;CR.ME=N.role==='watch'?-1:(typeof m.you==='number'?m.you:null);N.msg='';
  const G=CR.G,mine=G&&!G.over&&CR.ME===G.cur;
  if(mine&&N.lastTurn!==G.turnNo){N.lastTurn=G.turnNo;navigator.vibrate?.(150)}
  rerender();
 }
}

// ---------------------------------------------------------------- leaving and coming back
function leave(quiet){
 clearTimeout(N.retry);
 if(N.mode==='host'&&!quiet)lsSet(LS+'-hosted',null);
 if(N.mode==='host')conns.forEach((v,c)=>{send({t:'reject',why:'The host ended the game.'},c);try{c.close()}catch(e){}});
 conns.clear();if(N.peer)try{N.peer.destroy()}catch(e){}stopRelay();
 N.peer=null;N.conn=null;N.pending=null;N.mode=null;N.lobby=null;N.seats=[];N.watchers=0;N.msg='';N.via=null;
 CR.G=null;CR.ME=null;try{sessionStorage.removeItem(LS)}catch(e){}
 if(!quiet)rerender();else bar();
}
function boot(){
 const d=load();N.name=d.name||lsGet(LS+'-name')||'';
 if(typeof Peer==='undefined'&&!hasRelay()){N.mode='local';N.msg='';rerender();
  const el=document.createElement('div');el.id='net-bar';el.innerHTML='<span>Online play could not load (no internet?). Playing on this screen.</span>';document.body.appendChild(el);return}
 if(d.mode==='host'&&d.code){N.code=d.code;N.role=d.role||'player';N.seats=(d.seats||[]).map(s=>({name:s.name,host:s.host,bot:s.bot||null}));
  if(d.G)CR.G=d.G;if(d.biome)CR.setupBiome=d.biome;if(d.opts)CR.setupOpts=d.opts;
  host(N.role,true);return}
 if(d.mode==='client'&&d.code){join(d.code,d.role||'player');return}
 rerender();
}
// heartbeat: a phone that sleeps can drop the link without saying so
setInterval(()=>{
 if(N.mode==='client'&&N.conn){send({t:'ping',seq:N.seq});if(Date.now()-(N.heard||0)>15000){const c=N.conn;N.conn=null;try{c.close()}catch(e){}
  N.msg=N.lobby?'Lost the host. Reconnecting…':`Can't reach game ${N.code}. Is the host's page open, with the screen on? Trying again…`;rerender();connect()}}
 if(N.mode==='host')conns.forEach((v,c)=>{if(Date.now()-(v.heard||Date.now())>20000){try{c.close()}catch(e){}dropConn(c)}});
},5000);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState!=='visible')return;
 if(N.mode==='client'&&!N.conn)connect();
 if(N.mode==='client'&&N.peer&&N.peer.disconnected&&!N.peer.destroyed)try{N.peer.reconnect()}catch(e){}
 if(N.mode==='host'&&N.peer&&N.peer.disconnected&&!N.peer.destroyed)try{N.peer.reconnect()}catch(e){}
 if(N.mode==='host'&&hasRelay()&&!(N.relays||[]).some(c=>c.connected))hostRelay()});
window.NET={get active(){return N.mode==='host'},get mode(){return N.mode},sync(skipSave){broadcast();if(!skipSave)save()},screen,seatsHTML,extra,click,
 debug:()=>({mode:N.mode,via:N.via,conn:!!N.conn,seq:N.seq,heardAgo:Date.now()-(N.heard||0),msg:N.msg,relays:(N.relays||[]).map(c=>c.connected),rconns:N.rconns?[...N.rconns.keys()]:[],conns:[...conns.values()].map(v=>({seat:v.seat,ago:Date.now()-v.heard}))})};
boot();
})();
