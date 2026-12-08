'use strict';
// 낱말 잇기 — 우리말샘 끝말잇기 서버 (방마다 최대 5명)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const MAXP = 5;
const PUB = path.join(__dirname, 'public');
const DATA = path.join(__dirname, 'data');

// ── 사전 ──
const GEN = new Set(), NON = new Set(), PROP = new Set(), FIRST = new Map();
for (const w of fs.readFileSync(path.join(DATA, 'words.txt'), 'utf8').split('\n')) {
  if (!w) continue;
  if (w[0] === '!') { NON.add(w.slice(1)); continue; }
  if (w[0] === '@') { PROP.add(w.slice(1)); continue; }
  GEN.add(w);
  let a = FIRST.get(w[0]); if (!a) FIRST.set(w[0], a = []); a.push(w);
}
console.log(`우리말샘 사전: 일반어 ${GEN.size}, 고유명 ${PROP.size}, 방언 등 ${NON.size}`);
const shardCache = new Map();
function defs(w) {
  const k = Math.floor((w.charCodeAt(0) - 0xAC00) / 256);
  if (!shardCache.has(k)) {
    try { shardCache.set(k, JSON.parse(fs.readFileSync(path.join(DATA, 'd', k + '.json'), 'utf8'))); }
    catch (e) { shardCache.set(k, {}); }
    if (shardCache.size > 12) shardCache.delete(shardCache.keys().next().value);
  }
  return shardCache.get(k)[w] || [];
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
  if (GEN.has(w) || (g.set.d && NON.has(w)) || (g.set.p && PROP.has(w))) return null;
  if (NON.has(w)) return '방언·북한어·옛말은 이 판에서 막혀 있어요';
  if (PROP.has(w)) return '지명·인명·책 이름은 이 판에서 막혀 있어요';
  return '우리말샘 명사에 없는 낱말이에요';
}
function hints(g) {
  const pool = [...(FIRST.get(g.syl) || []), ...(g.alt !== g.syl ? FIRST.get(g.alt) || [] : [])];
  const out = [];
  for (let i = 0; i < 60 && out.length < 3 && pool.length; i++) {
    const w = pool[Math.floor(Math.random() * pool.length)];
    if (w.length <= 3 && !g.used.has(w) && !out.includes(w)) out.push(w);
  }
  return out;
}

// ── 방 ──
const rooms = new Map();
let nextId = 1;
function getRoom(code) {
  let r = rooms.get(code);
  if (!r) {
    r = { code, members: [], set: { r: 5, t: 90, d: 0, p: 0 }, ph: 'lobby', pl: [], cur: 0, rd: 0, syl: '끝', alt: '끝',
      ch: [], used: new Set(), n: 0, ev: { id: 0 }, turnEnd: 0, roundEnd: 0, phaseEnd: 0, tm: 15000, loser: 0, gid: 0 };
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
    pl: r.pl.map(p => ({ id: p.id, n: p.n, s: p.s, on: p.on })),
    members: r.members.map(m => ({ id: m.id, n: m.nick, w: m.watch })),
    host: host(r) ? host(r).id : 0,
    ch: r.ch.slice(-14),
    tl: Math.max(0, r.turnEnd - now), rl: Math.max(0, r.roundEnd - now), pe: Math.max(0, r.phaseEnd - now),
  };
}
function broadcast(r) {
  const msg = JSON.stringify({ t: 'state', g: wire(r) });
  for (const m of r.members) if (m.ws.readyState === 1) m.ws.send(msg);
  r.lastPub = Date.now();
}
function nextOn(r, i) {
  for (let k = 1; k <= r.pl.length; k++) { const j = (i + k) % r.pl.length; if (r.pl[j].on) return j; }
  return -1;
}
function startGame(r) {
  const lp = lobbyPlayers(r); if (!lp.length) return;
  r.gid++; r.pl = lp.map(m => ({ id: m.id, n: m.nick, s: 0, on: true, key: m.key })); r.rd = 0;
  startRound(r, 0);
}
function startRound(r, first) {
  r.rd++; r.syl = START[Math.floor(Math.random() * START.length)]; r.alt = dueum(r.syl);
  r.ch = []; r.used = new Set(); r.n = 0;
  r.cur = r.pl[first] && r.pl[first].on ? first : nextOn(r, first);
  if (r.cur < 0) { r.ph = 'lobby'; broadcast(r); return; }
  const now = Date.now();
  r.ph = 'ready'; r.phaseEnd = now + 2600; r.roundEnd = now + 2600 + r.set.t * 1000; r.turnEnd = r.roundEnd; r.tm = 15000;
  ev(r, { k: 'start', rd: r.rd, syl: r.syl }); broadcast(r);
}
function startTurn(r) {
  const now = Date.now();
  r.tm = Math.min(Math.max(5000, 15000 - r.n * 600), Math.max(0, r.roundEnd - now));
  r.turnEnd = now + r.tm;
}
function fail(r, why) {
  const i = r.cur, pen = Math.min(r.pl[i].s, 30); r.pl[i].s -= pen;
  ev(r, { k: 'fail', i, why, pen, hint: hints(r) });
  r.ph = 'roundEnd'; r.phaseEnd = Date.now() + 4200; r.loser = i; broadcast(r);
}
function say(r, m, w, k) {
  if (r.ph !== 'play' || !r.pl[r.cur] || r.pl[r.cur].id !== m.id) return;
  if (k !== `${r.gid}.${r.rd}.${r.n}`) return;
  w = String(w || '').trim().slice(0, 20);
  const left = r.turnEnd - Date.now(); if (left <= 0) return;
  const why = check(w, r);
  if (why) { ev(r, { k: 'no', w, i: r.cur, why }); broadcast(r); return; }
  const i = r.cur, pts = w.length * 10 + Math.floor(left / 1000) * 2;
  r.pl[i].s += pts; r.ch.push([w, i]); r.used.add(w); r.n++;
  r.syl = w[w.length - 1]; r.alt = dueum(r.syl);
  ev(r, { k: 'ok', w, i, pts, d: defs(w) });
  const nx = nextOn(r, i); r.cur = nx < 0 ? i : nx; startTurn(r); broadcast(r);
}
function tick(r) {
  const now = Date.now(); let ch = false;
  for (const p of r.pl) { const on = r.members.some(m => m.id === p.id); if (p.on !== on) { p.on = on; ch = true; } }
  if (r.ph !== 'lobby' && r.ph !== 'over' && !r.pl.some(p => p.on)) { r.ph = 'lobby'; ch = true; }
  if (r.ph === 'ready' && now >= r.phaseEnd) { r.ph = 'play'; startTurn(r); ch = true; }
  else if (r.ph === 'play') {
    if (!r.pl[r.cur].on) { const nx = nextOn(r, r.cur); if (nx >= 0) { r.cur = nx; startTurn(r); ch = true; } }
    if (now >= r.roundEnd) return fail(r, '라운드 시간이 끝났어요');
    if (now >= r.turnEnd) return fail(r, '시간 안에 잇지 못했어요');
  } else if (r.ph === 'roundEnd' && now >= r.phaseEnd) {
    if (r.rd >= r.set.r) { r.ph = 'over'; ev(r, { k: 'over' }); ch = true; } else return startRound(r, r.loser);
  }
  if (ch || now - (r.lastPub || 0) > 1000) broadcast(r);
}
setInterval(() => { for (const r of rooms.values()) tick(r); }, 200);

// ── 웹 서버 ──
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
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
  const m = { id: nextId++, ws, nick: '', watch: false, room: null, key: '' };
  ws.on('message', raw => {
    let msg; try { msg = JSON.parse(raw); } catch (e) { return; }
    if (msg.t === 'join' && !m.room) {
      m.nick = clean(msg.nick).slice(0, 8) || '손님' + m.id;
      const code = (String(msg.code || '').toLowerCase().replace(/[^a-z0-9-]/g, '') || 'class1').slice(0, 20);
      m.room = getRoom(code);
      m.key = String(msg.key || '').replace(/[^a-z0-9]/gi, '').slice(0, 32);
      // 끊겼다 다시 들어온 선수는 같은 자리로 돌아온다
      const back = m.key && m.room.pl.find(p => p.key === m.key && !m.room.members.some(x => x.id === p.id));
      if (back) m.id = back.id;
      m.room.members.push(m);
      ws.send(JSON.stringify({ t: 'hello', you: m.id }));
      broadcast(m.room); return;
    }
    const r = m.room; if (!r) return;
    const isHost = host(r) === m, idle = r.ph === 'lobby' || r.ph === 'over';
    if (msg.t === 'watch') { m.watch = !!msg.v; broadcast(r); }
    else if (msg.t === 'set' && isHost && idle && msg.set) {
      const s = msg.set;
      r.set = { r: [3, 5, 7, 10].includes(+s.r) ? +s.r : 5, t: [60, 90, 120, 180].includes(+s.t) ? +s.t : 90, d: s.d ? 1 : 0, p: s.p ? 1 : 0 };
      broadcast(r);
    } else if (msg.t === 'start' && isHost && idle) startGame(r);
    else if (msg.t === 'say') say(r, m, msg.w, msg.k);
  });
  ws.on('close', () => {
    const r = m.room; if (!r) return;
    r.members = r.members.filter(x => x !== m);
    if (!r.members.length) rooms.delete(r.code); else broadcast(r);
  });
});
server.listen(PORT, () => {
  console.log(`낱말 잇기 서버가 켜졌어요: http://localhost:${PORT}`);
  const nets = require('os').networkInterfaces();
  for (const list of Object.values(nets)) for (const a of list || [])
    if (a.family === 'IPv4' && !a.internal) console.log(`  같은 와이파이의 학생들은 → http://${a.address}:${PORT}`);
});
