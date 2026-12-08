{
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const COLORS=['#e2553a','#1f4fbf','#18794e','#b7791f','#8e44ad'];
const MAXP=5,SYL=/^[가-힣]{2,}$/;
const SHOP=[
  {k:'hint',kind:'use',name:'힌트 쪽지',price:25,d:'내 차례에 이을 수 있는 낱말 하나를 나만 봐요'},
  {k:'time',kind:'use',name:'시간 +5초',price:20,d:'내 차례 시간을 5초 늘려요 (차례마다 한 번)'},
  {k:'potion',kind:'use',name:'에너지 물약',price:30,d:'판 중에 에너지를 40 채워요 (라운드마다 한 번)'},
  {k:'c0',kind:'color',name:'먹색 이름',price:0,v:''},{k:'c1',kind:'color',name:'주홍 이름',price:60,v:'#e2553a'},
  {k:'c2',kind:'color',name:'쪽빛 이름',price:60,v:'#1f4fbf'},{k:'c3',kind:'color',name:'초록 이름',price:60,v:'#18794e'},
  {k:'c4',kind:'color',name:'황금 이름',price:150,v:'#b7791f'},{k:'c5',kind:'color',name:'보라 이름',price:150,v:'#8e44ad'},
  {k:'t0',kind:'title',name:'칭호 없음',price:0},{k:'t1',kind:'title',name:'낱말 새싹',price:40},{k:'t2',kind:'title',name:'끝말 사냥꾼',price:100},
  {k:'t3',kind:'title',name:'두음 법칙 박사',price:150},{k:'t4',kind:'title',name:'한방 장인',price:250},{k:'t5',kind:'title',name:'우리말 지킴이',price:400},
];
const okColor=c=>/^#[0-9a-f]{6}$/i.test(c||'')?c:'';

let ws=null,me=0,user=null,wire=null,recvAt=0,seenEv=-1,inRoom=false,pending=[],retry=0;
let nick='',token='',key='';
try{nick=localStorage.getItem('nt-nick')||'';token=localStorage.getItem('nt-token')||'';key=sessionStorage.getItem('nt-key')||''}catch(e){}
if(!key){key=Math.random().toString(36).slice(2)+Math.random().toString(36).slice(2);try{sessionStorage.setItem('nt-key',key)}catch(e){}}
$('nick').value=nick;
const h=location.hash.slice(1);if(/^[a-z0-9-]{1,20}$/i.test(h))$('code').value=h;
const store=(k,v)=>{try{v?localStorage.setItem(k,v):localStorage.removeItem(k)}catch(e){}};

// ── 연결 ──
function connState(on,text){$('conn').innerHTML=`<span class="dot${on?' on':''}"></span>`+esc(text)}
function send(o){if(ws&&ws.readyState===1)ws.send(JSON.stringify(o));else pending.push(o)}
function connect(){
  ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host);
  connState(false,'연결하는 중…');
  ws.onopen=()=>{retry=0;connState(true,'연결됨');
    if(token)ws.send(JSON.stringify({t:'resume',token}));
    if(inRoom)ws.send(JSON.stringify(joinMsg()));
    const q=pending;pending=[];for(const o of q)ws.send(JSON.stringify(o));};
  ws.onmessage=e=>{let m;try{m=JSON.parse(e.data)}catch(x){return}on(m)};
  ws.onclose=()=>{connState(false,'끊김 — 다시 잇는 중');setTimeout(connect,Math.min(8000,1000*2**retry++))};
}
function on(m){
  if(m.t==='hello'){me=m.you;inRoom=true;showRoomUI();$('clog').innerHTML='';for(const c of m.chat||[])addChat(c);setChat(true)}
  else if(m.t==='chat')addChat(m);
  else if(m.t==='state'){wire=m.g;recvAt=Date.now();refresh()}
  else if(m.t==='auth'){token=m.token;store('nt-token',token);user=m.user;renderMe();$('authMsg').textContent=''}
  else if(m.t==='authErr'){if(m.silent){token='';store('nt-token','');renderMe();return}$('authMsg').textContent=m.why;$('authMsg').style.color='#d32f2f';shake($('pin'))}
  else if(m.t==='me'){user=m.user;renderMe();if(!user){token='';store('nt-token','')}}
  else if(m.t==='left'){inRoom=false;wire=null;me=0;seenEv=-1;showRoomUI();resetBoard();setChat(false);$('clog').innerHTML='<div class="c sys">방에 들어가면 친구들과 이야기할 수 있어요.</div>'}
  else if(m.t==='shopMsg'){$('shopMsg').textContent=m.why;$('shopMsg').style.color=m.ok?'var(--ok)':'#d32f2f'}
  else if(m.t==='rank')renderRank(m);
  else if(m.t==='admin')renderAdmin(m);
  else if(m.t==='armed'){armed=m.skill;renderSkills()}
  else if(m.t==='suggested'){const b=$('sugBtn');if(b){b.disabled=true;b.textContent=m.ok?'요청했어요':m.why}}
  else if(m.t==='hint'){$('hintOut').innerHTML=m.w?`힌트: <b>${esc(m.w)}</b>`:'힌트로 줄 낱말을 찾지 못했어요'}
}
connect();

// ── 기술 ──
const SK={combo:60,reverse:40,skip:40,blast:100},SKN=['combo','reverse','skip','blast'];let armed=null;
function renderSkills(){
  const w=inRoom?wire:null,mi=myIdx(w),p=w&&mi>=0?w.pl[mi]:null,myTurn=!!(p&&w.ph==='play'&&w.cur===mi);
  $('skills').hidden=!(p&&w.ph!=='lobby'&&w.ph!=='over');if(!p)return;
  if(!myTurn)armed=null;
  $('myKi').textContent=p.k||0;
  for(const b of $('skills').querySelectorAll('button')){const s=b.dataset.s;b.disabled=!myTurn||(p.k||0)<SK[s];b.classList.toggle('on',armed===s)}
}
function arm(s){const w=wire,mi=myIdx(w);if(!w||w.ph!=='play'||w.cur!==mi)return;const p=w.pl[mi];if(armed!==s&&(p.k||0)<SK[s])return;send({t:'arm',skill:armed===s?null:s})}
$('skills').onclick=e=>{const b=e.target.closest('button[data-s]');if(b){arm(b.dataset.s);$('word').focus()}};
$('word').addEventListener('keydown',e=>{if(/^[1-4]$/.test(e.key)&&!e.isComposing){e.preventDefault();arm(SKN[+e.key-1])}});
function burst(text,blue){const b=$('burst');b.textContent=text;b.classList.toggle('blue',!!blue);b.classList.remove('go');void b.offsetWidth;b.classList.add('go')}

// ── 채팅 ──
function setChat(on){$('ctext').disabled=!on;$('csend').disabled=!on}
function addChat(c){
  const box=$('clog'),near=box.scrollHeight-box.scrollTop-box.clientHeight<60,d=document.createElement('div');
  if(c.sys){d.className='c sys'+(c.own?' own':'');d.textContent=c.text}
  else{d.className='c'+(c.id===me?' mine':'');const b=document.createElement('b');b.textContent=c.from+(c.g?'(손님)':'');if(okColor(c.c)&&c.id!==me)b.style.color=c.c;d.append(b,document.createTextNode(c.text))}
  box.append(d);while(box.children.length>80)box.firstChild.remove();if(near||c.id===me)box.scrollTop=box.scrollHeight;
}
$('csay').addEventListener('submit',e=>{e.preventDefault();const go=()=>{const t=$('ctext').value.trim();if(!t)return;send({t:'chat',text:t});$('ctext').value=''};if(chatComposing)setTimeout(go,30);else go()});
let chatComposing=false;$('ctext').addEventListener('compositionstart',()=>chatComposing=true);$('ctext').addEventListener('compositionend',()=>chatComposing=false);

// ── 계정 ──
function auth(kind){
  const id=$('uid').value.trim(),pin=$('pin').value.trim();$('authMsg').style.color='';
  if(!/^[가-힣a-zA-Z0-9_]{2,10}$/.test(id)){$('authMsg').textContent='아이디는 한글·영문·숫자 2~10자예요';shake($('uid'));return}
  if(!/^\d{4,6}$/.test(pin)){$('authMsg').textContent='비밀번호는 숫자 4~6자리예요';shake($('pin'));return}
  send({t:kind,id,pin});$('pin').value='';
}
$('login').onclick=()=>auth('login');$('signup').onclick=()=>auth('signup');
$('pin').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing)auth('login')});
$('logout').onclick=()=>{send({t:'logout'});token='';store('nt-token','');user=null;renderMe()};
function renderMe(){
  $('authBox').hidden=!!user;$('meBox').hidden=!user;
  $('coin').hidden=!user;
  if(user){
    $('coin').textContent=`${user.coins.toLocaleString()} 코인`;
    const c=SHOP.find(x=>x.k===user.color),t=SHOP.find(x=>x.k===user.title);
    $('meName').innerHTML=`<span style="color:${okColor(c&&c.v)||'inherit'}">${esc(user.id)}</span>`+(t&&t.k!=='t0'?`<span class="ti">${esc(t.name)}</span>`:'');
    $('meStats').innerHTML=[['누적 점수',user.total],['판',user.games],['1등',user.wins]].map(([a,b])=>`<div><b>${Number(b).toLocaleString()}</b>${a}</div>`).join('');
  }
  $('logout').disabled=inRoom;$('logout').title=inRoom?'방을 나간 뒤 로그아웃할 수 있어요':'';
  renderItems();if($('shop').open)renderShop();
}
// ── 방 ──
function joinMsg(){return {t:'join',nick:$('nick').value.trim().slice(0,8),code:$('code').value,key,watch:$('watch').checked}}
function enter(){
  if(!user){const n=$('nick').value.trim();if(!n){document.querySelector('details.guest').open=true;$('authMsg').textContent='로그인하거나, 손님 이름을 넣어요';$('authMsg').style.color='#d32f2f';$('nick').focus();return}store('nt-nick',n)}
  const code=($('code').value.toLowerCase().replace(/[^a-z0-9-]/g,'')||'class1').slice(0,20);$('code').value=code;
  try{history.replaceState(null,'','#'+code)}catch(e){}
  send(joinMsg());$('enter').disabled=true;
}
$('enter').onclick=enter;
$('code').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing)enter()});
$('leave').onclick=()=>send({t:'leave'});
function showRoomUI(){
  $('lobby').hidden=inRoom;$('setCard').hidden=!inRoom;$('enter').disabled=false;
  $('roomlbl').textContent=inRoom?'방 '+$('code').value:'';renderMe();
}
function resetBoard(){
  $('rd').textContent='대기실';$('whoTurn').textContent='';$('tiles').innerHTML='<div class="tile">끝</div><div class="tile">말</div>';
  $('hint').textContent='방 코드를 넣고 들어가요.';$('chain').innerHTML='';$('pl').innerHTML='<div class="spec">방에 들어가면 함께할 친구가 보여요.</div>';
  $('specs').textContent='';$('cnt').textContent='';$('msg').className='msg';$('msg').textContent='국립국어원 사전에 실린 명사를 받아요. 앞 낱말의 끝 글자로 시작해야 하고, 두음 법칙(력→역, 라→나)도 인정해요.';
  $('word').disabled=true;$('send').disabled=true;$('items').hidden=true;$('mission').hidden=true;document.title='낱말 잇기 · 우리말샘';paintTimers();
}
$('watch').onchange=()=>send({t:'watch',v:$('watch').checked});
const sendSet=()=>send({t:'set',set:{r:+$('sR').value,t:+$('sT').value,d:$('sD').checked,p:$('sP').checked}});
for(const id of['sR','sT','sD','sP'])$(id).onchange=sendSet;
$('start').onclick=()=>{sendSet();send({t:'start'})};

function lobbyPlayers(w){return w.members.filter(m=>!m.w).slice(0,MAXP)}
function myIdx(w){return w?w.pl.findIndex(p=>p.id===me):-1}
function left(ms){return Math.max(0,ms-(Date.now()-recvAt))}
function paintTimers(){
  const w=inRoom?wire:null,bt=$('bTurn'),br=$('bRound');
  if(!w||(w.ph!=='play'&&w.ph!=='ready')){for(const b of[bt,br]){b.querySelector('.fl').style.width='0';b.lastElementChild.textContent='–';b.classList.remove('low')}return}
  const tl=w.ph==='play'?left(w.tl):w.tm,rl=left(w.rl);
  bt.querySelector('.fl').style.width=(w.ph==='play'?Math.min(100,tl/w.tm*100):100)+'%';bt.lastElementChild.textContent=(tl/1000).toFixed(1)+'초';bt.classList.toggle('low',w.ph==='play'&&tl<3000);
  br.querySelector('.fl').style.width=Math.min(100,rl/(w.set.t*1000)*100)+'%';br.lastElementChild.textContent=Math.ceil(rl/1000)+'초';
}
setInterval(paintTimers,100);
setInterval(()=>send({t:'ping'}),60000); // 무료 호스팅이 판 도중 잠들지 않게
const nameHtml=(n,c,ti,guest,tags='')=>`<span style="color:${okColor(c)||'inherit'}">${esc(n)}</span><small>${guest?' 손님':''}${tags}</small>${ti?`<span class="ti">${esc(ti)}</span>`:''}`;
function renderItems(){
  const w=inRoom?wire:null,mi=myIdx(w),myTurn=!!(w&&w.ph==='play'&&mi>=0&&w.cur===mi);
  $('items').hidden=!(user&&w&&mi>=0&&w.ph!=='lobby'&&w.ph!=='over');
  if(!user)return;
  $('nHint').textContent=user.items.hint||0;$('nTime').textContent=user.items.time||0;$('nPot').textContent=user.items.potion||0;
  const myP=w&&mi>=0?w.pl[mi]:null;
  $('usePot').disabled=!myP||!(w.ph==='play'||w.ph==='ready')||!(user.items.potion>0)||myP.e>=100||potRd===`${w.gid}.${w.rd}`;
  const ui=(w&&w.ui)||{};
  $('useHint').disabled=!myTurn||!(user.items.hint>0)||!!ui.hint;$('useTime').disabled=!myTurn||!(user.items.time>0)||!!ui.time;
}
let potRd='';
$('usePot').onclick=()=>{const w=wire;if(w)potRd=`${w.gid}.${w.rd}`;send({t:'use',item:'potion'});renderItems()};
$('useHint').onclick=()=>send({t:'use',item:'hint'});$('useTime').onclick=()=>send({t:'use',item:'time'});
let lastTurnKey='';const prevE={};
function refresh(){
  const w=wire;if(!w||!inRoom)return;const mi=myIdx(w),isHost=w.host===me,idle=w.ph==='lobby'||w.ph==='over';
  for(const id of['sR','sT','sD','sP'])$(id).disabled=!isHost||!idle;
  $('sR').value=w.set.r;$('sT').value=w.set.t;$('sD').checked=!!w.set.d;$('sP').checked=!!w.set.p;
  $('start').hidden=!isHost;$('start').disabled=!(isHost&&idle&&lobbyPlayers(w).length);
  $('start').textContent=w.ph==='over'?'한 판 더':'게임 시작';
  $('setNote').textContent=isHost?(idle?'방장이에요. 모두 들어오면 시작을 눌러요.':'판이 진행 중이에요.'):'방장이 판을 열면 시작해요.';
  const inGame=w.ph!=='lobby';
  const rows=inGame?w.pl.map((p,i)=>({nm:p.n,c:p.c,ti:p.ti,g:p.g,s:p.s,e:p.e,k:p.k,hurt:prevE[p.id]!=null&&p.e<prevE[p.id],me:p.id===me,cur:w.ph==='play'&&i===w.cur,gone:!p.on,sc:COLORS[i%5],host:p.id===w.host}))
    :lobbyPlayers(w).map((m,i)=>({nm:m.n,c:m.c,ti:m.ti,g:m.g,s:'',me:m.id===me,cur:false,gone:false,sc:COLORS[i%5],host:m.id===w.host}));
  $('pl').innerHTML=rows.length?rows.map(r=>`<div class="p${r.cur?' cur':''}${r.gone?' gone':''}${r.hurt?' hurt':''}"><i style="background:${r.sc}"></i><span class="nm">${nameHtml(r.nm,r.c,r.ti,r.g,(r.me?' 나':'')+(r.host?' 방장':'')+(r.gone?' 나감':''))}</span><span class="sc">${r.s}</span>${r.e!=null&&w.ph!=='over'?`<span class="en" title="에너지 ${r.e}"><i class="${r.e<=30?'low':r.e<=60?'mid':''}" style="width:${Math.max(0,Math.min(100,+r.e||0))}%"></i></span><span class="ki${r.k>=100?' max':''}" title="기 ${r.k}"><i style="width:${Math.max(0,Math.min(100,+r.k||0))}%"></i></span>`:''}</div>`).join(''):'<div class="spec">아직 아무도 없어요.</div>';
  if(inGame)for(const p of w.pl)prevE[p.id]=p.e;
  const ids=new Set(inGame?w.pl.map(p=>p.id):lobbyPlayers(w).map(m=>m.id));
  const sp=w.members.filter(m=>!ids.has(m.id));
  $('specs').textContent=sp.length?'구경: '+sp.map(m=>m.n).join(', '):'';
  $('cnt').textContent=`${rows.length}/${MAXP}`;
  const tiles=$('tiles');
  if(w.ph==='lobby'){$('rd').textContent='대기실';$('whoTurn').textContent='';tiles.innerHTML='<div class="tile">끝</div><div class="tile">말</div>';$('hint').textContent='방장이 시작하면 첫 글자가 나와요.'}
  else{
    $('rd').textContent=w.ph==='over'||w.ph==='saving'?'판 끝':`${w.rd} / ${w.set.r} 라운드`;
    const cp=w.pl[w.cur];
    $('whoTurn').textContent=w.ph==='play'?(w.cur===mi?'내 차례!':`${cp?cp.n:''}의 차례`)+(w.combo?` (${w.combo+1}연타)`:'')+(w.armed&&w.cur!==mi?' · 기술 장전!':''):w.ph==='ready'?'곧 시작해요':'';
    if(w.ph==='over'){const rk=[...w.pl].sort((a,b)=>b.s-a.s);tiles.innerHTML=`<div class="tile" style="font-size:clamp(34px,7vw,56px)">${esc(rk[0].n.slice(0,3))}</div>`;$('hint').textContent=rk.slice(0,3).map((p,i)=>`${i+1}등 ${p.n} (${p.s}점)`).join(' · ')}
    else if(w.ph!=='saving'){tiles.innerHTML=`<div class="tile">${esc(w.syl)}</div>`+(w.alt!==w.syl?`<span class="or">또는</span><div class="tile alt">${esc(w.alt)}</div>`:'');$('hint').textContent=w.ph==='ready'?`${w.rd}라운드 첫 글자예요. 준비!`:(w.alt!==w.syl?'두음 법칙으로 둘 다 받아요.':`‘${w.syl}’(으)로 시작하는 낱말을 이어요.`)}
  }
  const ms=$('mission');ms.hidden=!w.mis;
  if(w.mis){const own=w.cur===mi;ms.classList.toggle('heal',!w.mis.atk);$('misTag').textContent=(own?'내 ':(w.pl[w.cur]?w.pl[w.cur].n+'의 ':''))+(w.mis.atk?'공격 미션':'회복 미션');$('misL').textContent=w.mis.l;$('misD').textContent=w.mis.d;$('misX').textContent='→ '+w.mis.x}
  const myTurn=w.ph==='play'&&mi>=0&&w.cur===mi,inp=$('word');
  inp.disabled=!myTurn;$('send').disabled=!myTurn;$('say').classList.toggle('mine',myTurn);
  inp.placeholder=myTurn?`‘${w.syl}’${w.alt!==w.syl?`/‘${w.alt}’`:''}(으)로 시작하는 낱말`:(inGame&&w.ph!=='over'&&mi<0?'이번 판은 구경 중이에요':'내 차례를 기다려요');
  const tk=`${w.gid}.${w.rd}.${w.n}.${w.cur}`;if(tk!==lastTurnKey){$('hintOut').textContent='';armed=null;if(myTurn){inp.focus();document.title='▶ 내 차례! · 낱말 잇기'}}if(!myTurn)document.title='낱말 잇기 · 우리말샘';lastTurnKey=tk;
  $('chain').innerHTML=inGame?w.ch.map(([x,i])=>`<span class="${w.pl[i]&&w.pl[i].id===me?'me':''}" style="border-left:5px solid ${COLORS[i%5]}">${esc(x)}</span>`).join(''):'';
  if(w.ev&&w.ev.id&&w.ev.id!==seenEv){const first=seenEv===-1;seenEv=w.ev.id;if(!first||w.ev.k!=='ok')showEv(w,w.ev)}
  $('dirLbl').textContent=inGame&&w.dir===-1&&w.ph==='play'?'↺ 거꾸로':'';
  renderItems();renderSkills();paintTimers();
}
const LOG=[];
function showEv(w,e){
  const m=$('msg'),who=w.pl[e.i]?w.pl[e.i].n:'';
  if(e.k==='start'){m.className='msg';m.innerHTML=`<b>${e.rd}라운드</b>첫 글자는 ‘${esc(e.syl)}’`;if(e.rd===1){LOG.length=0;renderLog()}}
  else if(e.k==='no'){const mine=w.pl[e.i]&&w.pl[e.i].id===me;m.className='msg no';m.innerHTML=`<b>${esc(e.w)}</b>${esc(who)} — ${esc(e.why)}`+(mine&&e.nf?'<button class="sug" id="sugBtn" type="button">선생님께 추가 요청</button>':'');if(mine){$('word').value=e.w;shake($('word'))}
    const sb=$('sugBtn');if(sb)sb.onclick=()=>{sb.disabled=true;send({t:'suggest',w:e.w})}}
  else if(e.k==='fail'){m.className='msg no';m.innerHTML=`<b>${esc(who)}</b>${esc(e.why)} (−${e.pen}점)`+(e.hint&&e.hint.length?`<br>이런 낱말이 있었어요: ${e.hint.map(esc).join(', ')}`:'')}
  else if(e.k==='item'){m.className='msg';m.innerHTML=`<b>${esc(who)}</b>${esc(e.name)}을(를) 썼어요`}
  else if(e.k==='over'){m.className='msg ok';
    const mine=(e.rewards||[]).find(r=>w.pl[r.i]&&w.pl[r.i].id===me);
    m.innerHTML='<b>판 끝!</b>'+(e.solo?'혼자 한 판이라 코인은 없어요.':mine?`코인 ${mine.coins}개를 받았어요!`:(myIdx(w)>=0&&!user?'로그인하면 코인과 랭킹 기록을 받을 수 있어요.':'점수를 확인해요.'))+' 방장이 ‘한 판 더’를 누를 수 있어요.'}
  else if(e.k==='ok'){const d=Array.isArray(e.d)?e.d:[];m.className='msg ok';m.innerHTML=`<b>${esc(e.w)}</b>${esc(who)} +${e.pts}점${e.fast?'<span class="hb">번개</span>':''}${e.hb?'<span class="hb">한방!</span>':''} <span class="spec">${d[0]?'— '+esc(d[0]):''}</span>`+missionText(w,e.mr)+skillText(w,e.sk);
    const ko=[...(e.mr?e.mr.hits:[]),...(e.sk?e.sk.hits:[])].some(h=>h.ko!=null);
    if(e.sk)burst(e.sk.k==='combo'?`${e.sk.combo}연타!`:e.sk.k==='reverse'?'순서 뒤집기!':e.sk.k==='skip'?'건너뛰기!':'기 폭발!',true);
    else if(ko)burst('쓰러짐!');else if(e.mr&&e.mr.hits.some(h=>(h.de||h.ds||0)<0))burst('공격 성공!');else if(e.hb)burst('한방!');
    LOG.unshift({w:e.w,who,d,c:COLORS[e.i%5]});if(LOG.length>40)LOG.pop();renderLog()}
}
function missionText(w,mr){
  if(!mr)return'';const nm=i=>esc(w.pl[i]?w.pl[i].n:'');
  const parts=mr.hits.map(h=>h.ko!=null?`${nm(h.i)} 에너지가 바닥나 쓰러졌어요! 점수 −${h.ko}`:h.de!=null?`${nm(h.i)} 에너지 ${h.de>0?'+':'−'}${Math.abs(h.de)}`:`${nm(h.i)} 점수 ${h.ds>=0?'+':'−'}${Math.abs(h.ds)}`);
  return `<span class="hit"><em>미션 성공! ${esc(mr.l)}</em> ${parts.join(' · ')||'맞힐 사람이 없었어요'}</span>`;
}
function skillText(w,sk){
  if(!sk)return'';const nm=i=>esc(w.pl[i]?w.pl[i].n:'');
  let t=sk.k==='combo'?`한 번 더! 다음 낱말은 점수 ×${(1+0.2*(sk.combo-1)).toFixed(1)}`:sk.k==='reverse'?'이제 차례가 거꾸로 돌아요':sk.k==='skip'?`${nm(sk.skipped)} 차례를 건너뛰어요`:sk.hits.map(h=>h.ko!=null?`${nm(h.i)} 쓰러짐! 점수 −${h.ko}`:h.de!=null?`${nm(h.i)} 에너지 −${Math.abs(h.de)}`:`${nm(h.i)} 점수 ${h.ds>=0?'+':'−'}${Math.abs(h.ds)}`).join(' · ')||'맞힐 사람이 없었어요';
  return `<span class="sk"><em>${esc(sk.name)}!</em> ${t}</span>`;
}
function renderLog(){$('log').innerHTML=LOG.length?LOG.map(x=>`<div><b style="color:${x.c}">${esc(x.w)}</b> <span class="spec">${esc(x.who)}</span><br>${x.d.map(esc).join('<br>')||'<span class="spec">뜻풀이 없음</span>'}</div>`).join(''):'<div class="spec">낱말과 우리말샘 뜻풀이가 여기에 쌓여요.</div>'}
function shake(f){f.classList.remove('shake');void f.offsetWidth;f.classList.add('shake')}

// ── 상점 ──
let shopKind='use';
function renderShop(){
  $('shopCoins').textContent=user?`가진 코인: ${user.coins.toLocaleString()}`:'로그인해야 살 수 있어요.';
  $('goods').innerHTML=SHOP.filter(x=>x.kind===shopKind).map(x=>{
    let btn,eq=false;
    if(!user)btn=`<button disabled>${x.price} 코인</button>`;
    else if(x.kind==='use')btn=`<button data-buy="${x.k}" ${user.coins<x.price?'disabled':''}>${x.price} 코인</button>`;
    else if(user.owned.includes(x.k)){eq=user[x.kind]===x.k;btn=eq?'<button disabled>쓰는 중</button>':`<button data-eq="${x.k}">쓰기</button>`}
    else btn=`<button data-buy="${x.k}" ${user.coins<x.price?'disabled':''}>${x.price} 코인</button>`;
    const sub=x.kind==='use'?`${esc(x.d)} · 가진 것 ${user?(user.items[x.k]||0):0}개`:x.kind==='color'?'참가자 목록에 이름이 이 색으로 보여요':'이름 아래에 칭호가 붙어요';
    return `<div class="good${eq?' eq':''}"><div><span class="nm" style="color:${okColor(x.v)||'inherit'}">${esc(x.name)}</span><small>${sub}</small></div>${btn}</div>`}).join('');
}
$('goods').onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.buy)send({t:'buy',item:b.dataset.buy});if(b.dataset.eq)send({t:'equip',item:b.dataset.eq})};
$('shopTabs').onclick=e=>{const b=e.target.closest('button');if(!b)return;shopKind=b.dataset.k;for(const x of $('shopTabs').children)x.classList.toggle('on',x===b);renderShop()};
$('openShop').onclick=()=>{$('shopMsg').textContent='';renderShop();$('shop').showModal()};
// ── 선생님 관리 ──
let admKey='';try{admKey=sessionStorage.getItem('nt-adm')||''}catch(e){}
const adm=o=>send({t:'admin',key:admKey,...o});
$('openAdmin').onclick=()=>{$('admNote').textContent='';if(admKey)adm({op:'list'});$('admin').showModal()};
$('admGo').onclick=()=>{admKey=$('admKey').value.trim();adm({op:'list'})};
$('admKey').addEventListener('keydown',e=>{if(e.key==='Enter')$('admGo').click()});
function renderAdmin(m){
  if(!m.ok){$('admLogin').hidden=false;$('admBody').hidden=true;$('admNote').textContent='';admKey='';try{sessionStorage.removeItem('nt-adm')}catch(e){}
    const n=document.createElement('div');n.className='spec';n.style.color='#d32f2f';n.textContent=m.why;$('admLogin').querySelector('.spec').replaceWith(n);return}
  try{sessionStorage.setItem('nt-adm',admKey)}catch(e){}
  $('admLogin').hidden=true;$('admBody').hidden=false;$('admNote').textContent=m.note||'';
  $('reqN').textContent=m.requests.length?`(${m.requests.length})`:'';
  $('admList').innerHTML=m.words.length?m.words.map(x=>`<div class="good"><div><span class="nm">${esc(x.w)}</span><small>${esc(x.d||'뜻풀이 없음')}</small></div><button data-rm="${esc(x.w)}">빼기</button></div>`).join(''):'<div class="spec">아직 더한 낱말이 없어요.</div>';
  $('admReq').innerHTML=m.requests.length?m.requests.map(x=>`<div class="good"><div><span class="nm">${esc(x.w)}</span><small>${esc(x.by)} · ${new Date(x.at).toLocaleString('ko-KR')}</small></div><div class="row" style="flex:none"><button data-ap="${esc(x.w)}" class="pri">더하기</button><button data-rj="${esc(x.w)}">지우기</button></div></div>`).join(''):'<div class="spec">들어온 요청이 없어요. 학생이 사전에 없는 낱말을 내면 ‘선생님께 추가 요청’을 누를 수 있어요.</div>';
}
$('admAdd').onclick=()=>{const w=$('admW').value.trim();if(!w)return;adm({op:'add',w,d:$('admD').value.trim()});$('admW').value='';$('admD').value=''};
$('admW').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing)$('admAdd').click()});
$('admList').onclick=e=>{const b=e.target.closest('button[data-rm]');if(b)adm({op:'remove',w:b.dataset.rm})};
$('admReq').onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.ap)adm({op:'approve',w:b.dataset.ap});if(b.dataset.rj)adm({op:'reject',w:b.dataset.rj})};
$('admPinGo').onclick=()=>{adm({op:'pin',id:$('admId').value.trim(),pin:$('admPin').value.trim()});$('admPin').value=''};
$('admTabs').onclick=e=>{const b=e.target.closest('button');if(!b)return;for(const x of $('admTabs').children)x.classList.toggle('on',x===b);for(const p of document.querySelectorAll('#admBody [data-p]'))p.hidden=p.dataset.p!==b.dataset.k};

// ── 랭킹 ──
let rankBy='total';const RH={total:'누적 점수',wins:'1등',best:'최고 점수',words:'낱말'};
function renderRank(m){
  if(m.by!==rankBy)return;$('rkHead').textContent=RH[m.by];
  $('rkBody').innerHTML=m.list.length?m.list.map((u,i)=>`<tr class="${user&&u.id===user.id?'me':''}"><td class="pos">${i+1}</td><td>${nameHtml(u.id,u.c,u.ti)}</td><td class="n">${Number(u.v).toLocaleString()}</td><td class="n">${u.games}</td></tr>`).join(''):'<tr><td colspan="4" class="spec">아직 기록이 없어요. 친구와 한 판을 끝내면 올라가요.</td></tr>';
}
$('rankTabs').onclick=e=>{const b=e.target.closest('button');if(!b)return;rankBy=b.dataset.k;for(const x of $('rankTabs').children)x.classList.toggle('on',x===b);$('rkBody').innerHTML='<tr><td colspan="4" class="spec">불러오는 중…</td></tr>';send({t:'rank',by:rankBy})};
$('openRank').onclick=()=>{$('rkBody').innerHTML='<tr><td colspan="4" class="spec">불러오는 중…</td></tr>';send({t:'rank',by:rankBy});$('rank').showModal()};
for(const d of document.querySelectorAll('dialog'))d.addEventListener('click',e=>{if(e.target===d||e.target.hasAttribute('data-close'))d.close()});

// ── 낱말 내기 ──
// 오타가 나면 스페이스 바 한 번으로 입력칸을 비운다(낱말에는 띄어쓰기가 없으니까)
$('word').addEventListener('input',()=>{if(/\s/.test($('word').value)){$('word').value='';$('word').classList.add('cleared');setTimeout(()=>$('word').classList.remove('cleared'),250)}});
let composing=false;$('word').addEventListener('compositionstart',()=>composing=true);$('word').addEventListener('compositionend',()=>composing=false);
$('say').addEventListener('submit',e=>{
  e.preventDefault();
  const go=()=>{const w=wire,word=$('word').value.trim();if(!w||!word||w.ph!=='play'||myIdx(w)!==w.cur)return;
    let why=null;if(!SYL.test(word))why='두 글자 이상 한글만 낼 수 있어요';else if(word[0]!==w.syl&&word[0]!==w.alt)why=`‘${w.syl}’${w.alt!==w.syl?` 또는 ‘${w.alt}’`:''}(으)로 시작해야 해요`;else if(w.ch.some(c=>c[0]===word))why='이번 라운드에 이미 나온 낱말이에요';
    if(why){$('msg').className='msg no';$('msg').innerHTML=`<b>${esc(word)}</b>${esc(why)}`;shake($('word'));return}
    $('word').value='';send({t:'say',w:word,k:`${w.gid}.${w.rd}.${w.n}`})};
  if(composing)setTimeout(go,30);else go();
});
resetBoard();renderMe();
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
}
