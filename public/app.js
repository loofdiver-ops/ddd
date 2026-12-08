{
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const COLORS=['#e2553a','#1f4fbf','#18794e','#b7791f','#8e44ad'];
const MAXP=5,SYL=/^[가-힣]{2,}$/;

let ws=null,me=0,wire=null,recvAt=0,seenEv=-1,joined=null,retry=0;
let nick='';try{nick=localStorage.getItem('nt-nick')||''}catch(e){}
let key='';try{key=sessionStorage.getItem('nt-key')||''}catch(e){}
if(!key){key=Math.random().toString(36).slice(2)+Math.random().toString(36).slice(2);try{sessionStorage.setItem('nt-key',key)}catch(e){}}
$('nick').value=nick;
const h=location.hash.slice(1);if(/^[a-z0-9-]{1,20}$/i.test(h))$('code').value=h;

function connState(on,text){$('conn').innerHTML=`<span class="dot${on?' on':''}"></span>`+esc(text)}
function send(o){if(ws&&ws.readyState===1)ws.send(JSON.stringify(o))}
function connect(){
  ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host);
  connState(false,'연결하는 중…');
  ws.onopen=()=>{retry=0;connState(true,'연결됨');send({t:'join',...joined});send({t:'watch',v:$('watch').checked})};
  ws.onmessage=e=>{let m;try{m=JSON.parse(e.data)}catch(x){return}
    if(m.t==='hello')me=m.you;
    else if(m.t==='state'){wire=m.g;recvAt=Date.now();refresh()}};
  ws.onclose=()=>{connState(false,'끊김 — 다시 잇는 중');setTimeout(connect,Math.min(8000,1000*2**retry++))};
}
function enter(){
  nick=$('nick').value.trim().slice(0,8);
  if(!nick){$('nick').focus();shake($('nick'));return}
  try{localStorage.setItem('nt-nick',nick)}catch(e){}
  const code=($('code').value.toLowerCase().replace(/[^a-z0-9-]/g,'')||'class1').slice(0,20);$('code').value=code;
  try{history.replaceState(null,'','#'+code)}catch(e){}
  joined={nick,code,key};$('roomlbl').textContent='방 '+code;
  $('lobby').hidden=true;$('setCard').hidden=false;connect();
}
$('enter').onclick=enter;
for(const id of['nick','code'])$(id).addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing)enter()});
$('watch').onchange=()=>send({t:'watch',v:$('watch').checked});
const sendSet=()=>send({t:'set',set:{r:+$('sR').value,t:+$('sT').value,d:$('sD').checked,p:$('sP').checked}});
for(const id of['sR','sT','sD','sP'])$(id).onchange=sendSet;
$('start').onclick=()=>{sendSet();send({t:'start'})};

function lobbyPlayers(w){return w.members.filter(m=>!m.w).slice(0,MAXP)}
function myIdx(w){return w?w.pl.findIndex(p=>p.id===me):-1}
function left(ms){return Math.max(0,ms-(Date.now()-recvAt))}
function paintTimers(){
  const w=wire,bt=$('bTurn'),br=$('bRound');
  if(!w||(w.ph!=='play'&&w.ph!=='ready')){for(const b of[bt,br]){b.querySelector('.fl').style.width='0';b.lastElementChild.textContent='–';b.classList.remove('low')}return}
  const tl=w.ph==='play'?left(w.tl):w.tm,rl=left(w.rl);
  bt.querySelector('.fl').style.width=(w.ph==='play'?Math.min(100,tl/w.tm*100):100)+'%';bt.lastElementChild.textContent=(tl/1000).toFixed(1)+'초';bt.classList.toggle('low',w.ph==='play'&&tl<3000);
  br.querySelector('.fl').style.width=Math.min(100,rl/(w.set.t*1000)*100)+'%';br.lastElementChild.textContent=Math.ceil(rl/1000)+'초';
}
setInterval(paintTimers,100);
setInterval(()=>send({t:'ping'}),60000); // 무료 호스팅이 판 도중 잠들지 않게
let lastTurnKey='';
function refresh(){
  const w=wire;if(!w)return;const mi=myIdx(w),isHost=w.host===me,idle=w.ph==='lobby'||w.ph==='over';
  for(const id of['sR','sT','sD','sP'])$(id).disabled=!isHost||!idle;
  $('sR').value=w.set.r;$('sT').value=w.set.t;$('sD').checked=!!w.set.d;$('sP').checked=!!w.set.p;
  $('start').hidden=!isHost;$('start').disabled=!(isHost&&idle&&lobbyPlayers(w).length);
  $('start').textContent=w.ph==='over'?'한 판 더':'게임 시작';
  $('setNote').textContent=isHost?(idle?'방장이에요. 모두 들어오면 시작을 눌러요.':'판이 진행 중이에요.'):'방장이 판을 열면 시작해요.';
  // 참가자
  const inGame=w.ph!=='lobby';
  const rows=inGame?w.pl.map((p,i)=>({nm:p.n,s:p.s,me:p.id===me,cur:w.ph==='play'&&i===w.cur,gone:!p.on,c:COLORS[i%5],host:p.id===w.host}))
    :lobbyPlayers(w).map((m,i)=>({nm:m.n,s:'',me:m.id===me,cur:false,gone:false,c:COLORS[i%5],host:m.id===w.host}));
  $('pl').innerHTML=rows.length?rows.map(r=>`<div class="p${r.cur?' cur':''}${r.gone?' gone':''}"><i style="background:${r.c}"></i><span class="nm">${esc(r.nm)}<small>${r.me?'나':''}${r.host?' 방장':''}${r.gone?' 나감':''}</small></span><span class="sc">${r.s}</span></div>`).join(''):'<div class="spec">아직 아무도 없어요.</div>';
  const ids=new Set(inGame?w.pl.map(p=>p.id):lobbyPlayers(w).map(m=>m.id));
  const sp=w.members.filter(m=>!ids.has(m.id));
  $('specs').textContent=sp.length?'구경: '+sp.map(m=>m.n).join(', '):'';
  $('cnt').textContent=`${rows.length}/${MAXP}`;
  // 판
  const tiles=$('tiles');
  if(w.ph==='lobby'){$('rd').textContent='대기실';$('whoTurn').textContent='';tiles.innerHTML='<div class="tile">끝</div><div class="tile">말</div>';$('hint').textContent='방장이 시작하면 첫 글자가 나와요.'}
  else{
    $('rd').textContent=w.ph==='over'?'판 끝':`${w.rd} / ${w.set.r} 라운드`;
    const cp=w.pl[w.cur];
    $('whoTurn').textContent=w.ph==='play'?(w.cur===mi?'내 차례!':`${cp?cp.n:''}의 차례`):w.ph==='ready'?'곧 시작해요':'';
    if(w.ph==='over'){const rk=[...w.pl].sort((a,b)=>b.s-a.s);tiles.innerHTML=`<div class="tile" style="font-size:clamp(34px,7vw,56px)">${esc(rk[0].n.slice(0,3))}</div>`;$('hint').textContent=rk.slice(0,3).map((p,i)=>`${i+1}등 ${p.n} (${p.s}점)`).join(' · ')}
    else{tiles.innerHTML=`<div class="tile">${esc(w.syl)}</div>`+(w.alt!==w.syl?`<span class="or">또는</span><div class="tile alt">${esc(w.alt)}</div>`:'');$('hint').textContent=w.ph==='ready'?`${w.rd}라운드 첫 글자예요. 준비!`:(w.alt!==w.syl?'두음 법칙으로 둘 다 받아요.':`‘${w.syl}’(으)로 시작하는 낱말을 이어요.`)}
  }
  const myTurn=w.ph==='play'&&mi>=0&&w.cur===mi,inp=$('word');
  inp.disabled=!myTurn;$('send').disabled=!myTurn;$('say').classList.toggle('mine',myTurn);
  inp.placeholder=myTurn?`‘${w.syl}’${w.alt!==w.syl?`/‘${w.alt}’`:''}(으)로 시작하는 낱말`:(inGame&&w.ph!=='over'&&mi<0?'이번 판은 구경 중이에요':'내 차례를 기다려요');
  const tk=`${w.gid}.${w.rd}.${w.n}.${w.cur}`;if(myTurn&&tk!==lastTurnKey){inp.focus();document.title='▶ 내 차례! · 낱말 잇기'}if(!myTurn)document.title='낱말 잇기 · 우리말샘';lastTurnKey=tk;
  $('chain').innerHTML=inGame?w.ch.map(([x,i])=>`<span class="${w.pl[i]&&w.pl[i].id===me?'me':''}" style="border-left:5px solid ${COLORS[i%5]}">${esc(x)}</span>`).join(''):'';
  if(w.ev&&w.ev.id&&w.ev.id!==seenEv){const first=seenEv===-1;seenEv=w.ev.id;if(!first||w.ev.k!=='ok')showEv(w,w.ev)}
  paintTimers();
}
const LOG=[];
function showEv(w,e){
  const m=$('msg'),who=w.pl[e.i]?w.pl[e.i].n:'';
  if(e.k==='start'){m.className='msg';m.innerHTML=`<b>${e.rd}라운드</b>첫 글자는 ‘${esc(e.syl)}’`;if(e.rd===1){LOG.length=0;renderLog()}}
  else if(e.k==='no'){m.className='msg no';m.innerHTML=`<b>${esc(e.w)}</b>${esc(who)} — ${esc(e.why)}`;if(w.pl[e.i]&&w.pl[e.i].id===me){$('word').value=e.w;shake($('word'))}}
  else if(e.k==='fail'){m.className='msg no';m.innerHTML=`<b>${esc(who)}</b>${esc(e.why)} (−${e.pen}점)`+(e.hint&&e.hint.length?`<br>이런 낱말이 있었어요: ${e.hint.map(esc).join(', ')}`:'')}
  else if(e.k==='over'){m.className='msg ok';m.innerHTML='<b>판 끝!</b>점수를 확인해요. 방장이 ‘한 판 더’를 누를 수 있어요.'}
  else if(e.k==='ok'){const d=Array.isArray(e.d)?e.d:[];m.className='msg ok';m.innerHTML=`<b>${esc(e.w)}</b>${esc(who)} +${e.pts}점 <span class="spec">${d[0]?'— '+esc(d[0]):''}</span>`;
    LOG.unshift({w:e.w,who,d,c:COLORS[e.i%5]});if(LOG.length>40)LOG.pop();renderLog()}
}
function renderLog(){$('log').innerHTML=LOG.length?LOG.map(x=>`<div><b style="color:${x.c}">${esc(x.w)}</b> <span class="spec">${esc(x.who)}</span><br>${x.d.map(esc).join('<br>')||'<span class="spec">뜻풀이 없음</span>'}</div>`).join(''):'<div class="spec">낱말과 우리말샘 뜻풀이가 여기에 쌓여요.</div>'}
function shake(f){f.classList.remove('shake');void f.offsetWidth;f.classList.add('shake')}

let composing=false;$('word').addEventListener('compositionstart',()=>composing=true);$('word').addEventListener('compositionend',()=>composing=false);
$('say').addEventListener('submit',e=>{
  e.preventDefault();
  const go=()=>{const w=wire,word=$('word').value.trim();if(!w||!word||w.ph!=='play'||myIdx(w)!==w.cur)return;
    let why=null;if(!SYL.test(word))why='두 글자 이상 한글만 낼 수 있어요';else if(word[0]!==w.syl&&word[0]!==w.alt)why=`‘${w.syl}’${w.alt!==w.syl?` 또는 ‘${w.alt}’`:''}(으)로 시작해야 해요`;else if(w.ch.some(c=>c[0]===word))why='이번 라운드에 이미 나온 낱말이에요';
    if(why){$('msg').className='msg no';$('msg').innerHTML=`<b>${esc(word)}</b>${esc(why)}`;shake($('word'));return}
    $('word').value='';send({t:'say',w:word,k:`${w.gid}.${w.rd}.${w.n}`})};
  if(composing)setTimeout(go,30);else go();
});
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
}
