'use strict';
// 낱말 잇기 — 우리말샘 끝말잇기 서버 (방마다 최대 5명, 계정·보상·상점·랭킹)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const makeStore = require('./store');
const filter = require('./filter');

const PORT = process.env.PORT || 3000;
const MAXP = 5;
const PUB = path.join(__dirname, 'public');
const DATA = path.join(__dirname, 'data');
const store = makeStore();

// 토큰 서명 열쇠: 환경 변수 SECRET, 없으면 data-store/secret 에 만들어 둔다
let SECRET = process.env.SECRET;
if (!SECRET) {
  const f = path.join(__dirname, 'data-store', 'secret');
  try { SECRET = fs.readFileSync(f, 'utf8').trim(); } catch (e) {
    SECRET = crypto.randomBytes(32).toString('hex');
    try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, SECRET); } catch (x) {}
  }
}

// 관리자 비밀번호: 환경 변수 ADMIN_KEY, 없으면 data-store/admin-key 에 만들어 둔다
let ADMIN_KEY = process.env.ADMIN_KEY;
if (!ADMIN_KEY) {
  const f = path.join(__dirname, 'data-store', 'admin-key');
  try { ADMIN_KEY = fs.readFileSync(f, 'utf8').trim(); } catch (e) {
    ADMIN_KEY = String(crypto.randomInt(10000000, 99999999));
    try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ADMIN_KEY); } catch (x) {}
  }
}

// ── 상점 ──
const SHOP = {
  c0: { kind: 'color', name: '먹색 이름', price: 0, v: '' },
  c1: { kind: 'color', name: '주홍 이름', price: 60, v: '#e2553a' },
  c2: { kind: 'color', name: '쪽빛 이름', price: 60, v: '#1f4fbf' },
  c3: { kind: 'color', name: '초록 이름', price: 60, v: '#18794e' },
  c4: { kind: 'color', name: '황금 이름', price: 150, v: '#b7791f' },
  c5: { kind: 'color', name: '보라 이름', price: 150, v: '#8e44ad' },
  t0: { kind: 'title', name: '칭호 없음', price: 0, v: '' },
  t1: { kind: 'title', name: '낱말 새싹', price: 40, v: '낱말 새싹' },
  t2: { kind: 'title', name: '끝말 사냥꾼', price: 100, v: '끝말 사냥꾼' },
  t3: { kind: 'title', name: '두음 법칙 박사', price: 150, v: '두음 법칙 박사' },
  t4: { kind: 'title', name: '한방 장인', price: 250, v: '한방 장인' },
  t5: { kind: 'title', name: '우리말 지킴이', price: 400, v: '우리말 지킴이' },
  hint: { kind: 'use', name: '힌트 쪽지', price: 25, v: '내 차례에 이을 수 있는 낱말 하나를 나만 봐요' },
  time: { kind: 'use', name: '시간 +5초', price: 20, v: '내 차례 시간을 5초 늘려요' },
  potion: { kind: 'use', name: '에너지 물약', price: 30, v: '에너지를 40 채워요(라운드마다 한 번)' },
};

// ── 사전 ──
const GEN = new Set(), NON = new Set(), PROP = new Set(), FIRST = new Map();
const START_NON = new Set(), START_PROP = new Set();
const CUSTOM = new Map(); // 선생님이 더한 낱말: 낱말 → { d: 뜻, at }
for (const w of fs.readFileSync(path.join(DATA, 'words.txt'), 'utf8').split('\n')) {
  if (!w) continue;
  if (w[0] === '!') { NON.add(w.slice(1)); START_NON.add(w[1]); continue; }
  if (w[0] === '@') { PROP.add(w.slice(1)); START_PROP.add(w[1]); continue; }
  GEN.add(w);
  let a = FIRST.get(w[0]); if (!a) FIRST.set(w[0], a = []); a.push(w);
}
function addFirst(w) { if (GEN.has(w)) return; let a = FIRST.get(w[0]); if (!a) FIRST.set(w[0], a = []); if (!a.includes(w)) a.push(w); }
function removeFirst(w) { if (GEN.has(w)) return; const a = FIRST.get(w[0]); if (a) { const i = a.indexOf(w); if (i >= 0) a.splice(i, 1); } }
// 한방단어: 끝 글자(두음 법칙 글자 포함)로 시작하는 낱말이 이 판의 사전에 하나도 없는 말
function hanbang(w, set) {
  const last = w[w.length - 1];
  for (const c of new Set([last, dueum(last)])) {
    const a = FIRST.get(c); if (a && a.some(x => x !== w)) return false;
    if (set.d && START_NON.has(c)) return false;
    if (set.p && START_PROP.has(c)) return false;
  }
  return true;
}
console.log(`국립국어원 사전(우리말샘·표준국어대사전·한국어기초사전): 일반어 ${GEN.size}, 고유명 ${PROP.size}, 방언 등 ${NON.size}`);
const shardCache = new Map();
function defs(w) {
  const k = Math.floor((w.charCodeAt(0) - 0xAC00) / 256);
  if (!shardCache.has(k)) {
    try { shardCache.set(k, JSON.parse(fs.readFileSync(path.join(DATA, 'd', k + '.json'), 'utf8'))); }
    catch (e) { shardCache.set(k, {}); }
    if (shardCache.size > 12) shardCache.delete(shardCache.keys().next().value);
  }
  const d = shardCache.get(k)[w];
  if (d && d.length) return d;
  const c = CUSTOM.get(w); return c ? ['[선생님이 더한 낱말] ' + (c.d || '뜻풀이 없음')] : [];
}

// ── 한글 ──
const SYL = /^[가-힣]{2,}$/;
function dueum(c) {
  const n = c.charCodeAt(0) - 0xAC00; if (n < 0 || n > 11171) return c;
  const cho = Math.floor(n / 588), jung = Math.floor(n % 588 / 28), jong = n % 28, I = [2, 6, 7, 12, 17, 20];
  let nc = cho; if (cho === 5) nc = I.includes(jung) ? 11 : 2; else if (cho === 2 && I.includes(jung)) nc = 11;
  return nc === cho ? c : String.fromCharCode(0xAC00 + nc * 588 + jung * 28 + jong);
}
const START = [...'사이아대고가수비오유소시무전기부자지구신도상정동마조연공장중주반일보삼경미인하다산우양개재모선단불제노세방서초금바백피안내천진화파나호영청관원감생어성외포강배해여계교문분실한발복남거저광물종만황통위두용과후매간목의건명토회애적등알국역봉요심추리석옥치김예당차평육입순작검갈귀군홍독송라왕항난태참현운결총민'];

function check(w, g) {
  if (!SYL.test(w)) return '두 글자 이상 한글만 낼 수 있어요';
  if (w[0] !== g.syl && w[0] !== g.alt) return `‘${g.syl}’${g.alt !== g.syl ? ` 또는 ‘${g.alt}’` : ''}(으)로 시작해야 해요`;
  if (g.used.has(w)) return '이번 라운드에 이미 나온 낱말이에요';
  if (filter.isBad(w)) return '바른말을 써요! 비속어는 받지 않아요';
  if (GEN.has(w) || CUSTOM.has(w) || (g.set.d && NON.has(w)) || (g.set.p && PROP.has(w))) {
    if (g.n === 0 && hanbang(w, g.set)) return '라운드 첫 차례에는 한방단어를 쓸 수 없어요';
    return null;
  }
  if (NON.has(w)) return '방언·북한어·옛말은 이 판에서 막혀 있어요';
  if (PROP.has(w)) return '지명·인명·책 이름은 이 판에서 막혀 있어요';
  return '국립국어원 사전에 없는 낱말이에요';
}
function pick(g, n, maxLen) {
  const pool = [...(FIRST.get(g.syl) || []), ...(g.alt !== g.syl ? FIRST.get(g.alt) || [] : [])];
  const out = [];
  for (let i = 0; i < 80 && out.length < n && pool.length; i++) {
    const w = pool[Math.floor(Math.random() * pool.length)];
    if (w.length <= maxLen && !g.used.has(w) && !out.includes(w) && !(g.n === 0 && hanbang(w, g.set))) out.push(w);
  }
  return out;
}

// ── 미션: 그 차례에 실제로 이을 수 있는 낱말로 만든다 ──
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const cho = c => { const n = c.charCodeAt(0) - 0xAC00; return n >= 0 && n < 11172 ? CHO[Math.floor(n / 588)] : c; };
const rnd = a => a[Math.floor(Math.random() * a.length)];
const MISSION_RATE = 0.6;
function genMission(r) {
  const pool = [...(FIRST.get(r.syl) || []), ...(r.alt !== r.syl ? FIRST.get(r.alt) || [] : [])].filter(w => !r.used.has(w) && !filter.isBad(w) && !(r.n === 0 && hanbang(w, r.set)));
  if (!pool.length) return null;
  const len = n => pool.filter(w => w.length === n);
  const order = ['pattern', 'pattern', 'long', 'contains', 'steal', 'heal', 'heal4'].sort(() => Math.random() - 0.5);
  for (const k of order) {
    if (k === 'pattern') { const c = len(3); if (!c.length) continue; const T = rnd(c);
      return { k, l: T[0] + cho(T[1]) + cho(T[2]), d: '3글자 초성 맞추기', x: '모두 에너지 −50', atk: true,
        test: w => w.length === 3 && w[0] === T[0] && cho(w[1]) === cho(T[1]) && cho(w[2]) === cho(T[2]) }; }
    if (k === 'long') { const N = pool.some(w => w.length >= 5) ? 5 : pool.some(w => w.length >= 4) ? 4 : 0; if (!N) continue;
      return { k, l: `${N}글자 이상`, d: '긴 낱말 내기', x: '다음 사람 에너지 −30', atk: true, test: w => w.length >= N }; }
    if (k === 'contains') { const c = pool.filter(w => w.length >= 3); if (!c.length) continue; const T = rnd(c); const ch = T[1 + Math.floor(Math.random() * (T.length - 1))];
      return { k, l: `‘${ch}’ 넣기`, d: '첫 글자 말고 이 글자가 들어간 낱말', x: '1등 점수 −40', atk: true, test: w => w.slice(1).includes(ch) }; }
    if (k === 'steal') { const T = rnd(pool); const ch = T[T.length - 1];
      return { k, l: `‘${ch}’(으)로 끝내기`, d: '이 글자로 끝나는 낱말', x: '다음 사람 점수 20 빼앗기', atk: true, test: w => w.length >= 2 && w.endsWith(ch) }; }
    if (k === 'heal') { const c = len(2); if (!c.length) continue; const T = rnd(c);
      return { k, l: T[0] + cho(T[1]), d: '2글자 초성 맞추기', x: '내 에너지 +40', test: w => w.length === 2 && w[0] === T[0] && cho(w[1]) === cho(T[1]) }; }
    if (k === 'heal4') { if (!len(4).length) continue;
      return { k, l: '딱 4글자', d: '4글자 낱말 내기', x: '내 에너지 +30', test: w => w.length === 4 }; }
  }
  return null;
}
// ── 기(氣)와 기술: 걸어 두고 낱말을 맞히면 발동한다 ──
const SKILLS = {
  reverse: { name: '순서 뒤집기', cost: 30,  d: '맞히면 차례 방향이 거꾸로' },
  skip:    { name: '건너뛰기',    cost: 30,  d: '맞히면 다음 사람을 건너뜀' },
  blast:   { name: '기 폭발',     cost: 100, d: '맞히면 1등 에너지 −60, 점수 40 빼앗기' },
};
// ── 카드: 낱말을 맞히면 무작위로 떨어지는 한 번짜리 공격·방어 ──
const CARDS = {
  bomb:   { name: '시한폭탄', d: '다음 사람 차례 시간이 절반', w: 3 },
  freeze: { name: '꽁꽁',     d: '다음 사람이 2.5초 동안 못 쳐요', w: 3 },
  mirror: { name: '거울',     d: '다음에 받는 공격 하나를 되돌려요', w: 2 },
  thief:  { name: '도둑',     d: '1등 점수 40을 바로 빼앗아요', w: 2 },
  gold:   { name: '황금 낱말', d: '이번 차례 낱말 점수 ×3', w: 2 },
  heal:   { name: '회복약',   d: '에너지 +50', w: 2 },
};
const CARD_KEYS = Object.keys(CARDS);
function drawCard() { const tot = CARD_KEYS.reduce((a, k) => a + CARDS[k].w, 0); let x = Math.random() * tot; for (const k of CARD_KEYS) { x -= CARDS[k].w; if (x < 0) return k; } return 'bomb'; }
const STREAK = [1, 1, 1.3, 1.6, 2]; // 연속 정답 배수(내 차례 기준)
const gainKi = (p, n) => { p.k = Math.max(0, Math.min(100, (p.k || 0) + n)); };
// 러시 게이지: 빨리·연속·미션·긴 낱말로 모인다. 가득 차면 러시(혼자 연달아 잇기) 한 번
const gainRush = (p, n) => { p.rg = Math.max(0, Math.min(100, (p.rg || 0) + n)); };
const RUSH_MS = 8000, RUSH_TURN = 3000;
const rushDmg = c => Math.min(90, 4 * c * (c + 1)); // 1:8 2:24 3:48 4:80 5+:90
function endRush(r) {
  const R = r.rush; r.rush = null; if (!R) return null;
  const hits = [];
  if (R.count > 0) r.pl.forEach((p, j) => { if (j !== R.i && p.on) hurt(r, R.i, j, { de: rushDmg(R.count), ds: 10 * R.count, steal: true }, hits); });
  ev(r, { k: 'rush', i: R.i, count: R.count, dmg: rushDmg(R.count), hits });
  return R;
}
function energy(r, i, d, out) {
  const p = r.pl[i]; p.e = Math.max(0, Math.min(100, p.e + d)); out.push({ i, de: d });
  if (d < 0) { gainKi(p, 15); gainRush(p, 10); } // 맞으면 기와 러시 게이지가 모인다(역전의 기회)
  if (p.e <= 0) { const pen = Math.min(p.s, 50); p.s -= pen; p.e = 60; out.push({ i, ko: pen }); }
}
// 공격 하나: 상대가 거울을 들고 있으면 공격한 사람에게 되돌아간다
function hurt(r, from, to, { de = 0, ds = 0, steal = false }, out) {
  let t = to;
  if (r.pl[to].mirror && to !== from) { r.pl[to].mirror = false; out.push({ i: to, mirror: true }); t = from; }
  if (ds) { const d = Math.min(ds, r.pl[t].s); r.pl[t].s -= d; out.push({ i: t, ds: -d }); if (steal && t !== from) { r.pl[from].s += d; out.push({ i: from, ds: d }); } }
  if (de) energy(r, t, -de, out);
}
const topOther = (r, i) => { let top = -1; r.pl.forEach((p, j) => { if (j !== i && p.on && (top < 0 || p.s > r.pl[top].s)) top = j; }); return top; };
function applyMission(r, i, M) {
  const out = []; const nx = nextOn(r, i);
  if (M.k === 'pattern') { r.pl.forEach((p, j) => { if (j !== i && p.on) hurt(r, i, j, { de: 50 }, out); }); }
  else if (M.k === 'long') { if (nx >= 0 && nx !== i) hurt(r, i, nx, { de: 30 }, out); }
  else if (M.k === 'contains') { const top = topOther(r, i); if (top >= 0) hurt(r, i, top, { ds: 40 }, out); }
  else if (M.k === 'steal') { if (nx >= 0 && nx !== i) hurt(r, i, nx, { ds: 25, steal: true }, out); }
  else if (M.k === 'heal') energy(r, i, 40, out);
  else if (M.k === 'heal4') energy(r, i, 30, out);
  return { l: M.l, x: M.x, hits: out };
}

// ── 계정 ──
const ID_RE = /^[가-힣a-zA-Z0-9_]{2,10}$/, PIN_RE = /^\d{4,6}$/;
const hashPin = (pin, salt) => crypto.scryptSync(pin, salt, 32).toString('hex');
function sign(key) {
  const exp = Date.now() + 1000 * 60 * 60 * 24 * 60; // 60일
  const body = Buffer.from(JSON.stringify({ k: key, e: exp })).toString('base64url');
  return body + '.' + crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
}
function verify(tok) {
  const [body, mac] = String(tok || '').split('.');
  if (!body || !mac) return null;
  const want = crypto.createHmac('sha256', SECRET).update(body).digest('base64url');
  if (mac.length !== want.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(want))) return null;
  try { const o = JSON.parse(Buffer.from(body, 'base64url').toString()); return o.e > Date.now() ? o.k : null; } catch (e) { return null; }
}
function pub(u) {
  return { id: u.id, coins: u.coins, total: u.total, games: u.games, wins: u.wins, words: u.words, best: u.best,
    owned: u.owned, color: u.color, title: u.title, items: u.items };
}
const look = u => u ? { c: (SHOP[u.color] || SHOP.c0).v, ti: (SHOP[u.title] || SHOP.t0).v } : { c: '', ti: '' };
const failMap = new Map(); // 아이디별 틀린 횟수
function locked(key) { const f = failMap.get(key); return f && f.n >= 8 && Date.now() - f.t < 60000; }
function failed(key) { const f = failMap.get(key) || { n: 0, t: 0 }; if (Date.now() - f.t > 60000) f.n = 0; f.n++; f.t = Date.now(); failMap.set(key, f); }

// ── 방 ──
const rooms = new Map();
let nextId = 1;
function getRoom(code) {
  let r = rooms.get(code);
  if (!r) {
    r = { code, members: [], set: { r: 3, t: 45, d: 1, p: 1, a: 1 }, ph: 'lobby', pl: [], cur: 0, rd: 0, syl: '끝', alt: '끝',
      ch: [], used: new Set(), n: 0, ev: { id: 0 }, turnEnd: 0, roundEnd: 0, phaseEnd: 0, tm: 15000, loser: 0, gid: 0, usedItem: {}, mis: null, chat: [], dir: 1, arm: null, combo: 0, rush: null, turnStart: 0, pend: {}, lockUntil: 0, golden: false, fever: false, autoAt: 0 };
    rooms.set(code, r);
  }
  return r;
}
const host = r => r.members[0];
const lobbyPlayers = r => r.members.filter(m => !m.watch).slice(0, MAXP);
function ev(r, o) { r.ev = { id: r.ev.id + 1, ...o }; }
function wire(r) {
  const now = Date.now();
  return {
    code: r.code, gid: r.gid, ph: r.ph, set: r.set, rd: r.rd, syl: r.syl, alt: r.alt, cur: r.cur, n: r.n, tm: r.tm, ev: r.ev,
    pl: r.pl.map(p => ({ id: p.id, n: p.n, s: p.s, e: p.e, k: p.k, rg: p.rg, st: p.st, cn: p.cards ? p.cards.length : 0, mi: !!p.mirror, on: p.on, g: !p.uid, ...look(p.user) })),
    dir: r.dir, armed: !!r.arm, combo: r.combo, rush: r.rush ? { i: r.rush.i, c: r.rush.count, left: Math.max(0, r.rush.until - now) } : null, fever: r.fever, gold: r.golden, lk: Math.max(0, r.lockUntil - now), bomb: !!r.pend.bomb, frz: !!r.pend.freeze,
    auto: r.ph === 'over' && r.autoAt ? Math.max(0, r.autoAt - now) : 0,
    mis: r.mis && r.ph === 'play' ? { l: r.mis.l, d: r.mis.d, x: r.mis.x, atk: !!r.mis.atk } : null,
    members: r.members.map(m => ({ id: m.id, n: m.nick, w: m.watch, g: !m.user, ...look(m.user) })),
    host: host(r) ? host(r).id : 0,
    ch: r.ch.slice(-14),
    tl: Math.max(0, r.turnEnd - now), rl: Math.max(0, r.roundEnd - now), pe: Math.max(0, r.phaseEnd - now),
    ui: r.usedItem,
  };
}
function broadcast(r) {
  const msg = JSON.stringify({ t: 'state', g: wire(r) });
  for (const m of r.members) if (m.ws.readyState === 1) m.ws.send(msg);
  r.lastPub = Date.now();
}
function nextOn(r, i) {
  const n = r.pl.length;
  for (let k = 1; k <= n; k++) { const j = ((i + k * (r.dir || 1)) % n + n) % n; if (r.pl[j].on) return j; }
  return -1;
}
function sendCards(r, i) {
  const p = r.pl[i]; const m = r.members.find(x => x.id === p.id);
  if (m && m.ws.readyState === 1) m.ws.send(JSON.stringify({ t: 'cards', gid: r.gid, list: p.cards || [] }));
}
function startGame(r) {
  const lp = lobbyPlayers(r); if (!lp.length) return;
  r.gid++; r.autoAt = 0;
  r.pl = lp.map(m => ({ id: m.id, n: m.nick, s: 0, on: true, key: m.key, uid: m.user ? m.user.key : null, user: m.user, w: 0, e: 100, k: 20, rg: 0, potRd: 0, st: 0, cards: [drawCard()], mirror: false }));
  r.rd = 0; r.rewarded = false;
  r.pl.forEach((p, i) => sendCards(r, i)); // 시작하자마자 카드 한 장
  startRound(r, 0);
}
function startRound(r, first) {
  r.rd++; r.syl = START[Math.floor(Math.random() * START.length)]; r.alt = dueum(r.syl);
  r.ch = []; r.used = new Set(); r.n = 0; r.dir = 1; r.arm = null; r.combo = 0; r.rush = null; r.pend = {}; r.fever = false;
  for (const p of r.pl) p.st = 0;
  r.cur = r.pl[first] && r.pl[first].on ? first : nextOn(r, first);
  if (r.cur < 0) { r.ph = 'lobby'; broadcast(r); return; }
  const now = Date.now();
  r.ph = 'ready'; r.phaseEnd = now + 1500; r.roundEnd = now + 1500 + r.set.t * 1000; r.turnEnd = r.roundEnd; r.tm = 10000;
  ev(r, { k: 'start', rd: r.rd, syl: r.syl }); broadcast(r);
}
function startTurn(r) {
  const now = Date.now();
  let base = r.rush ? Math.min(RUSH_TURN, Math.max(800, r.rush.until - now)) : Math.max(4000, 10000 - r.n * 400); // 차례 시간은 10초에서 4초까지 빠르게 준다
  if (r.pend.bomb) base = Math.max(2500, Math.round(base / 2));
  r.tm = Math.min(base, Math.max(0, r.roundEnd - now));
  r.turnEnd = now + r.tm; r.turnStart = now; r.arm = null; r.usedItem = {}; r.golden = false;
  r.lockUntil = r.pend.freeze ? now + 2500 : 0;
  if (r.pend.freeze) r.turnEnd += 2500, r.tm += 2500;
  r.pend = {};
  r.mis = !r.rush && ((r.fever && Math.random() < 0.6) || Math.random() < MISSION_RATE) ? genMission(r, true) : null;
}
function fail(r, why) {
  if (r.rush && Date.now() < r.roundEnd) { // 러시 중 시간이 다 되면 지는 게 아니라 러시가 끝난다
    const R = endRush(r); const nx = nextOn(r, R.i); r.cur = nx < 0 ? R.i : nx; startTurn(r); broadcast(r); return;
  }
  if (r.rush) endRush(r);
  const i = r.cur, pen = Math.min(r.pl[i].s, 30); r.pl[i].s -= pen; r.pl[i].st = 0;
  r.combo = 0; r.arm = null;
  ev(r, { k: 'fail', i, why, pen, hint: pick(r, 3, 3) });
  r.ph = 'roundEnd'; r.phaseEnd = Date.now() + 2500; r.loser = i; broadcast(r);
}
async function finish(r) {
  r.ph = 'over';
  const rank = r.pl.map((p, i) => i).sort((a, b) => r.pl[b].s - r.pl[a].s);
  const rewards = [];
  const counts = r.pl.length >= 2; // 혼자 한 판은 보상이 없다
  if (counts && !r.rewarded) {
    r.rewarded = true;
    for (let place = 0; place < rank.length; place++) {
      const p = r.pl[rank[place]];
      if (!p.uid) continue;
      const u = await store.get(p.uid); if (!u) continue;
      const coins = 5 + Math.floor(Math.max(0, p.s) / 10) + ([30, 20, 10][place] || 0);
      u.coins += coins; u.total += Math.max(0, p.s); u.games++; u.words += p.w; u.best = Math.max(u.best, p.s);
      if (place === 0 && p.s > 0) u.wins++;
      await store.put(u).catch(e => console.error('저장 실패', e.message));
      rewards.push({ i: rank[place], coins });
      for (const m of r.members) if (m.user && m.user.key === u.key) { m.user = u; sendMe(m); }
    }
  }
  r.autoAt = r.set.a ? Date.now() + 10000 : 0; // 10초 뒤 자동으로 다음 판
  ev(r, { k: 'over', rewards, solo: !counts }); broadcast(r);
}
function say(r, m, w, k) {
  if (r.ph !== 'play' || !r.pl[r.cur] || r.pl[r.cur].id !== m.id) return;
  if (k !== `${r.gid}.${r.rd}.${r.n}`) return;
  if (Date.now() < r.lockUntil) return; // 꽁꽁 얼어 있는 동안은 못 친다
  w = String(w || '').trim().slice(0, 20);
  const left = r.turnEnd - Date.now(); if (left <= 0) return;
  const why = check(w, r);
  if (why) { ev(r, { k: 'no', w, i: r.cur, why, nf: why === '국립국어원 사전에 없는 낱말이에요' }); broadcast(r); return; }
  const i = r.cur, me = r.pl[i], fast = Date.now() - r.turnStart - (r.lockUntil ? 2500 : 0) < 2500;
  me.st = (me.st || 0) + 1;
  const mult = (r.rush ? 1.5 : 1) * STREAK[Math.min(me.st, 4)] * (r.fever ? 2 : 1) * (r.golden ? 3 : 1) * (w.length >= 5 ? 1.5 : 1);
  const pts = Math.round((w.length * 10 + Math.floor(left / 1000) * 3) * mult);
  me.s += pts; me.w++; r.ch.push([w, i]); r.used.add(w); r.n++;
  const regen = []; energy(r, i, 5, regen); // 낱말을 이을 때마다 에너지 +5
  gainKi(me, 15 + (fast ? 10 : 0) + (w.length >= 5 ? 10 : 0));
  if (!r.rush) gainRush(me, 6 + (fast ? 5 : 0) + (me.st >= 3 ? 5 : 0) + (w.length >= 5 ? 12 : 0));
  const mr = r.mis && r.mis.test(w) ? applyMission(r, i, r.mis) : null;
  if (mr) { gainKi(me, 20); gainRush(me, 25); }
  r.syl = w[w.length - 1]; r.alt = dueum(r.syl);
  // 카드가 떨어질 확률: 기본 20%, 5글자 이상 +35%, 피버 +20%, 미션 성공 +30%
  let drop = null;
  if ((me.cards || []).length < 3 && Math.random() < 0.2 + (w.length >= 5 ? 0.35 : 0) + (r.fever ? 0.2 : 0) + (mr ? 0.3 : 0)) { drop = drawCard(); me.cards.push(drop); sendCards(r, i); }
  // 걸어 둔 기술 발동
  let sk = null, nx;
  const arm = r.arm; r.arm = null;
  if (arm && (me.k || 0) >= SKILLS[arm].cost) {
    me.k -= SKILLS[arm].cost; sk = { k: arm, name: SKILLS[arm].name, hits: [] };
    if (arm === 'reverse') r.dir = -(r.dir || 1);
    if (arm === 'blast') { const top = topOther(r, i); if (top >= 0) hurt(r, i, top, { de: 60, ds: 40, steal: true }, sk.hits); }
  }
  let rushNow = null;
  if (r.rush && r.rush.i === i) { r.rush.count++; rushNow = r.rush.count; }
  if (r.rush && Date.now() < r.rush.until) nx = i; // 러시 중에는 내 차례가 이어진다
  else {
    if (r.rush) { ev(r, { k: 'ok', w, i, pts, d: defs(w), rushN: rushNow }); endRush(r); }
    nx = nextOn(r, i);
    if (sk && sk.k === 'skip' && nx >= 0 && nx !== i) { sk.skipped = nx; nx = nextOn(r, nx); }
  }
  if (!(rushNow && nx !== i)) ev(r, { k: 'ok', w, i, pts, mult: Math.round(mult * 10) / 10, st: me.st, d: defs(w), mr, hb: hanbang(w, r.set), fast, sk, drop: drop ? 1 : 0, jp: w.length >= 5, rushN: rushNow });
  r.cur = nx < 0 ? i : nx; startTurn(r); broadcast(r);
}
function playCard(r, m, slot) {
  const i = r.pl.findIndex(p => p.id === m.id); if (i < 0 || r.ph !== 'play' || r.cur !== i) return;
  const p = r.pl[i]; const card = (p.cards || [])[slot]; if (!card) return;
  p.cards.splice(slot, 1); sendCards(r, i);
  const hits = [];
  if (card === 'bomb') r.pend.bomb = true;
  else if (card === 'freeze') r.pend.freeze = true;
  else if (card === 'mirror') p.mirror = true;
  else if (card === 'gold') r.golden = true;
  else if (card === 'heal') energy(r, i, 50, hits);
  else if (card === 'thief') { const top = topOther(r, i); if (top >= 0) hurt(r, i, top, { ds: 40, steal: true }, hits); }
  ev(r, { k: 'card', i, card, name: CARDS[card].name, hits }); broadcast(r);
}
async function useItem(r, m, item) {
  if (!m.user || !['hint', 'time', 'potion'].includes(item)) return;
  const u = m.user; if (!(u.items[item] > 0)) return;
  if (item === 'potion') {
    const i = r.pl.findIndex(p => p.id === m.id);
    if (i < 0 || !['play', 'ready'].includes(r.ph) || r.pl[i].potRd === r.rd || r.pl[i].e >= 100) return;
    u.items.potion--; r.pl[i].potRd = r.rd; r.pl[i].e = Math.min(100, r.pl[i].e + 40);
    await store.put(u).catch(() => {});
    ev(r, { k: 'item', i, item, name: SHOP.potion.name }); sendMe(m); broadcast(r); return;
  }
  if (r.ph !== 'play' || !r.pl[r.cur] || r.pl[r.cur].id !== m.id || r.usedItem[item]) return;
  u.items[item]--; r.usedItem[item] = 1;
  await store.put(u).catch(() => {});
  if (item === 'time') { r.turnEnd = Math.min(r.turnEnd + 5000, r.roundEnd); r.tm += 5000; }
  else { const w = pick(r, 1, 4)[0] || pick(r, 1, 20)[0]; m.ws.send(JSON.stringify({ t: 'hint', w: w || '' })); }
  ev(r, { k: 'item', i: r.cur, item, name: SHOP[item].name });
  sendMe(m); broadcast(r);
}
function tick(r) {
  const now = Date.now(); let ch = false;
  for (const p of r.pl) { const on = r.members.some(m => m.id === p.id); if (p.on !== on) { p.on = on; ch = true; } }
  if (r.ph !== 'lobby' && r.ph !== 'over' && !r.pl.some(p => p.on)) { r.ph = 'lobby'; ch = true; }
  if (r.ph === 'ready' && now >= r.phaseEnd) { r.ph = 'play'; startTurn(r); ch = true; }
  else if (r.ph === 'play') {
    if (!r.fever && r.roundEnd - now <= 15000) { r.fever = true; ev(r, { k: 'fever' }); ch = true; } // 마지막 15초는 피버 타임
    if (!r.pl[r.cur].on) { const nx = nextOn(r, r.cur); if (nx >= 0) { r.cur = nx; startTurn(r); ch = true; } }
    if (now >= r.roundEnd) return fail(r, '라운드 시간이 끝났어요');
    if (now >= r.turnEnd) return fail(r, '시간 안에 잇지 못했어요');
  } else if (r.ph === 'roundEnd' && now >= r.phaseEnd) {
    if (r.rd >= r.set.r) { r.ph = 'saving'; finish(r).catch(e => { console.error(e); r.ph = 'over'; broadcast(r); }); return; }
    return startRound(r, r.loser);
  } else if (r.ph === 'over' && r.autoAt && now >= r.autoAt) { r.autoAt = 0; if (lobbyPlayers(r).length) return startGame(r); }
  if (ch || (r.ph !== 'saving' && now - (r.lastPub || 0) > 1000)) broadcast(r);
}
setInterval(() => { for (const r of rooms.values()) tick(r); }, 200);

function leaveRoom(m) {
  const r = m.room; if (!r) return;
  r.members = r.members.filter(x => x !== m); m.room = null;
  if (!r.members.length) rooms.delete(r.code); else broadcast(r);
}
function chat(r, from, text, extra = {}) {
  const c = { t: 'chat', from: from ? from.nick : '', id: from ? from.id : 0, g: from ? !from.user : false, ...(from ? look(from.user) : {}), text, at: Date.now(), ...extra };
  r.chat.push(c); if (r.chat.length > 40) r.chat.shift();
  const msg = JSON.stringify(c); for (const m of r.members) if (m.ws.readyState === 1) m.ws.send(msg);
}
// ── 관리자(선생님) ──
let adminFails = { n: 0, t: 0 };
async function admin(m, msg) {
  if (Date.now() - adminFails.t > 60000) adminFails.n = 0;
  if (adminFails.n >= 5) return reply(m, { t: 'admin', ok: false, why: '여러 번 틀려서 1분 동안 잠겼어요' });
  const given = String(msg.key || '');
  const ok = given.length === ADMIN_KEY.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(ADMIN_KEY));
  if (!ok) { adminFails.n++; adminFails.t = Date.now(); return reply(m, { t: 'admin', ok: false, why: '관리자 비밀번호가 맞지 않아요' }); }
  let note = '';
  if (msg.op === 'add' || msg.op === 'approve') {
    const w = String(msg.w || '').trim(), d = clean(msg.d).slice(0, 80);
    if (!SYL.test(w) || w.length > 12) note = '두 글자 이상 한글 낱말만 더할 수 있어요(12자까지)';
    else if (filter.isBad(w)) note = '비속어는 더할 수 없어요';
    else if (GEN.has(w)) note = `‘${w}’은(는) 이미 국립국어원 사전에 있어요`;
    else {
      CUSTOM.set(w, { d, at: Date.now() }); addFirst(w);
      await store.putMeta('words', Object.fromEntries(CUSTOM)); note = `‘${w}’을(를) 더했어요`;
    }
    if (msg.op === 'approve' || note.endsWith('더했어요') || note.includes('이미')) {
      const req = ((await store.getMeta('requests')) || []).filter(x => x.w !== w); await store.putMeta('requests', req);
    }
  } else if (msg.op === 'remove') {
    const w = String(msg.w || ''); if (CUSTOM.delete(w)) { removeFirst(w); await store.putMeta('words', Object.fromEntries(CUSTOM)); note = `‘${w}’을(를) 뺐어요`; }
  } else if (msg.op === 'reject') {
    const w = String(msg.w || ''); const req = ((await store.getMeta('requests')) || []).filter(x => x.w !== w); await store.putMeta('requests', req); note = `‘${w}’ 요청을 지웠어요`;
  } else if (msg.op === 'pin') {
    const key = String(msg.id || '').trim().toLowerCase(), pin = String(msg.pin || '');
    const u = await store.get(key);
    if (!u) note = '그런 아이디가 없어요';
    else if (!PIN_RE.test(pin)) note = '새 비밀번호는 숫자 4~6자리예요';
    else { u.salt = crypto.randomBytes(16).toString('hex'); u.hash = hashPin(pin, u.salt); await store.put(u); failMap.delete(key); note = `${u.id}의 비밀번호를 바꿨어요`; }
  }
  const req = (await store.getMeta('requests')) || [];
  reply(m, { t: 'admin', ok: true, note, words: [...CUSTOM].map(([w, v]) => ({ w, d: v.d })).sort((a, b) => a.w.localeCompare(b.w, 'ko')), requests: req.slice().reverse() });
}
function sendMe(m) { if (m.ws.readyState === 1) m.ws.send(JSON.stringify({ t: 'me', user: m.user ? pub(m.user) : null })); }
const reply = (m, o) => { if (m.ws.readyState === 1) m.ws.send(JSON.stringify(o)); };

// ── 웹 서버 ──
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/') p = '/index.html';
  const file = path.join(PUB, path.normalize(p).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('없는 페이지예요'); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(buf);
  });
});
const wss = new WebSocketServer({ server, maxPayload: 4096 });
const clean = s => String(s || '').replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁯<>]/g, '').trim();
wss.on('connection', ws => {
  const m = { id: nextId++, ws, nick: '', watch: false, room: null, key: '', user: null };
  let busy = Promise.resolve();
  ws.on('message', raw => { busy = busy.then(() => handle(raw)).catch(e => console.error(e)); });
  async function handle(raw) {
    let msg; try { msg = JSON.parse(raw); } catch (e) { return; }
    const r = m.room;
    switch (msg.t) {
      case 'signup': case 'login': {
        if (m.room) return;
        const id = clean(msg.id), pin = String(msg.pin || ''), key = id.toLowerCase();
        if (!ID_RE.test(id)) return reply(m, { t: 'authErr', why: '아이디는 한글·영문·숫자 2~10자예요' });
        if (!PIN_RE.test(pin)) return reply(m, { t: 'authErr', why: '비밀번호는 숫자 4~6자리예요' });
        if (msg.t === 'signup' && filter.isBad(id)) return reply(m, { t: 'authErr', why: '바른말로 된 아이디를 골라요' });
        if (locked(key)) return reply(m, { t: 'authErr', why: '여러 번 틀려서 1분 동안 잠겼어요' });
        let u = await store.get(key);
        if (msg.t === 'signup') {
          if (u) return reply(m, { t: 'authErr', why: '이미 있는 아이디예요. 다른 아이디를 골라요' });
          const salt = crypto.randomBytes(16).toString('hex');
          u = { key, id, salt, hash: hashPin(pin, salt), coins: 50, total: 0, games: 0, wins: 0, words: 0, best: 0,
            owned: ['c0', 't0'], color: 'c0', title: 't0', items: { hint: 1, time: 1 }, created: Date.now() };
          await store.put(u);
        } else {
          if (!u || u.hash !== hashPin(pin, u.salt)) { failed(key); return reply(m, { t: 'authErr', why: '아이디나 비밀번호가 맞지 않아요' }); }
        }
        m.user = u; return reply(m, { t: 'auth', token: sign(key), user: pub(u) });
      }
      case 'resume': {
        const key = verify(msg.token); const u = key && await store.get(key);
        if (!u) return reply(m, { t: 'authErr', why: '', silent: true });
        m.user = u; return reply(m, { t: 'auth', token: msg.token, user: pub(u) });
      }
      case 'logout': if (!m.room) { m.user = null; sendMe(m); } return;
      case 'buy': {
        const it = SHOP[msg.item]; const u = m.user; if (!it || !u) return;
        if (it.kind !== 'use' && u.owned.includes(msg.item)) return reply(m, { t: 'shopMsg', why: '이미 가지고 있어요' });
        if (u.coins < it.price) return reply(m, { t: 'shopMsg', why: '코인이 모자라요' });
        if (it.kind === 'use' && (u.items[msg.item] || 0) >= 9) return reply(m, { t: 'shopMsg', why: '9개까지만 가질 수 있어요' });
        u.coins -= it.price;
        if (it.kind === 'use') u.items[msg.item] = (u.items[msg.item] || 0) + 1; else u.owned.push(msg.item);
        await store.put(u); reply(m, { t: 'shopMsg', why: `${it.name}을(를) 샀어요`, ok: true }); sendMe(m);
        if (r) broadcast(r); return;
      }
      case 'equip': {
        const it = SHOP[msg.item]; const u = m.user;
        if (!it || !u || it.kind === 'use' || !u.owned.includes(msg.item)) return;
        u[it.kind] = msg.item; await store.put(u); sendMe(m); if (r) broadcast(r); return;
      }
      case 'rank': {
        const by = ['total', 'wins', 'best', 'words'].includes(msg.by) ? msg.by : 'total';
        const list = (await store.top(by, 30)).filter(u => u.games > 0).map(u => ({ id: u.id, v: u[by], games: u.games, ...look(u) }));
        return reply(m, { t: 'rank', by, list });
      }
      case 'join': {
        if (m.room) return;
        m.nick = m.user ? m.user.id : (clean(msg.nick).slice(0, 8) || '손님' + m.id);
        if (filter.isBad(m.nick)) m.nick = '손님' + m.id;
        const code = (String(msg.code || '').toLowerCase().replace(/[^a-z0-9-]/g, '') || 'class1').slice(0, 20);
        const room = getRoom(code);
        m.key = String(msg.key || '').replace(/[^a-z0-9]/gi, '').slice(0, 32);
        // 끊겼다 다시 들어온 선수는 같은 자리로 돌아온다
        const back = m.key && room.pl.find(p => p.key === m.key && !room.members.some(x => x.id === p.id));
        if (back) { m.id = back.id; back.user = m.user; }
        m.room = room; room.members.push(m); m.watch = !!msg.watch;
        reply(m, { t: 'hello', you: m.id, code, chat: room.chat }); broadcast(room);
        if (back) sendCards(room, room.pl.indexOf(back));
        chat(room, null, `${m.nick} 님이 들어왔어요`, { sys: true }); return;
      }
      case 'leave': { const rr = m.room; leaveRoom(m); if (rr && rr.members.length) chat(rr, null, `${m.nick} 님이 나갔어요`, { sys: true }); return reply(m, { t: 'left' }); }
      case 'chat': {
        if (!m.room) return;
        const now = Date.now(); m.chatT = (m.chatT || []).filter(t => now - t < 5000);
        if (m.chatT.length >= 5) return reply(m, { t: 'chat', sys: true, text: '채팅을 조금 천천히 해요', at: now, own: true });
        const text = clean(msg.text).slice(0, 100); if (!text) return;
        m.chatT.push(now); const f = filter.clean(text);
        chat(m.room, m, f.text);
        if (f.bad) reply(m, { t: 'chat', sys: true, text: '고운 말을 써요. 나쁜 말은 ♡로 바꿨어요', at: now, own: true });
        return;
      }
      case 'ping': return;
      case 'suggest': {
        const w = String(msg.w || '').trim();
        if (!SYL.test(w) || w.length > 12 || filter.isBad(w) || GEN.has(w) || CUSTOM.has(w)) return reply(m, { t: 'suggested', ok: false, why: '요청할 수 없는 낱말이에요' });
        const now = Date.now(); if (now - (m.sugT || 0) < 5000) return reply(m, { t: 'suggested', ok: false, why: '조금 있다가 다시 요청해요' });
        m.sugT = now;
        const req = (await store.getMeta('requests')) || [];
        if (!req.some(x => x.w === w)) { req.push({ w, by: m.nick, at: now }); while (req.length > 200) req.shift(); await store.putMeta('requests', req); }
        return reply(m, { t: 'suggested', ok: true, w });
      }
      case 'admin': return admin(m, msg);
    }
    if (!r) return;
    const isHost = host(r) === m, idle = r.ph === 'lobby' || r.ph === 'over';
    if (msg.t === 'watch') { m.watch = !!msg.v; broadcast(r); }
    else if (msg.t === 'set' && isHost && idle && msg.set) {
      const s = msg.set;
      r.set = { r: [3, 5, 7].includes(+s.r) ? +s.r : 3, t: [30, 45, 60, 90].includes(+s.t) ? +s.t : 45, d: s.d ? 1 : 0, p: s.p ? 1 : 0, a: s.a ? 1 : 0 };
      if (!r.set.a) r.autoAt = 0;
      broadcast(r);
    } else if (msg.t === 'start' && isHost && idle) startGame(r);
    else if (msg.t === 'say') say(r, m, msg.w, msg.k);
    else if (msg.t === 'use') await useItem(r, m, msg.item);
    else if (msg.t === 'card') playCard(r, m, +msg.slot);
    else if (msg.t === 'rush') {
      const i = r.cur, p = r.pl[i];
      if (r.ph !== 'play' || !p || p.id !== m.id || r.rush || (p.rg || 0) < 100) return;
      p.rg = 0; const now = Date.now(); r.rush = { i, count: 0, until: Math.min(now + RUSH_MS, r.roundEnd) };
      r.turnEnd = Math.min(now + RUSH_TURN, r.rush.until); r.tm = r.turnEnd - now; r.turnStart = now; r.mis = null;
      ev(r, { k: 'rushOn', i }); broadcast(r);
    }
    else if (msg.t === 'arm') {
      const p = r.pl[r.cur];
      if (r.ph !== 'play' || !p || p.id !== m.id) return;
      if (msg.skill === null || msg.skill === r.arm) r.arm = null;
      else if (SKILLS[msg.skill] && (p.k || 0) >= SKILLS[msg.skill].cost) r.arm = msg.skill;
      reply(m, { t: 'armed', skill: r.arm }); broadcast(r);
    }
  }
  ws.on('close', () => { const rr = m.room; leaveRoom(m); if (rr && rr.members.length) chat(rr, null, `${m.nick} 님의 연결이 끊겼어요`, { sys: true }); });
});
store.init().then(async () => {
  console.log(`계정 저장소: ${store.kind}, 계정 ${await store.count()}개`);
  const saved = (await store.getMeta('words')) || {};
  for (const [w, v] of Object.entries(saved)) { CUSTOM.set(w, v); addFirst(w); }
  console.log(`선생님이 더한 낱말: ${CUSTOM.size}개`);
  console.log(process.env.ADMIN_KEY ? '관리자 비밀번호: ADMIN_KEY 환경 변수의 값' : `관리자 비밀번호: ${ADMIN_KEY} (data-store/admin-key)`);
  server.listen(PORT, () => {
    console.log(`낱말 잇기 서버가 켜졌어요: http://localhost:${PORT}`);
    for (const list of Object.values(require('os').networkInterfaces())) for (const a of list || [])
      if (a.family === 'IPv4' && !a.internal) console.log(`  같은 와이파이의 학생들은 → http://${a.address}:${PORT}`);
  });
}).catch(e => { console.error('계정 저장소에 연결하지 못했어요:', e.message); process.exit(1); });
