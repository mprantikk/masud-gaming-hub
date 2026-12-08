// Table tennis: score keeping (engine), physics and rally rules (src/tt.js), and the host/guest sync over a slow link.
const assert = require('assert');
const { make } = require('./harness');
const T = require('../src/tt.js'), C = T.C;
const eq = (a, b, m) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), m);

// ---------- score keeping ----------
{
  const { ctx } = make();
  let st = ctx.ttInit_(2, 3);
  const servers = [];
  for (let i = 0; i < 6; i++) { servers.push(st.server); ctx.ttPointCore_(st, i % 2); }
  eq(servers, [0, 0, 1, 1, 0, 0], 'two serves each');
  st = ctx.ttInit_(2, 3); st.score = [10, 10]; ctx.ttServe_(st);
  const deuce = []; for (let i = 0; i < 4; i++) { deuce.push(st.server); ctx.ttPointCore_(st, i % 2); }
  eq(deuce, [0, 1, 0, 1], 'one serve each from 10-10');
  eq(st.score, [12, 12]); assert.strictEqual(st.games[0], 0, 'no game without 2 clear points');
  let r = ctx.ttPointCore_(st, 1); assert(!r.gameWon); r = ctx.ttPointCore_(st, 1);
  assert(r.gameWon && !r.matchWon); eq(st.games, [0, 1]); eq(st.score, [0, 0]); assert.strictEqual(st.gi, 1);
  assert.strictEqual(st.server, 1, 'the other player serves first in game 2');
  for (let i = 0; i < 11; i++) r = ctx.ttPointCore_(st, 1);
  assert(r.matchWon && st.phase === 'over' && st.winnerTeam === 1, 'best of 3: two games win');
  // 2v2 order: A1, B1, A2, B2 (the receiver serves next)
  st = ctx.ttInit_(4, 1); const order = [];
  for (let i = 0; i < 8; i++) { if (i % 2 === 0) order.push(st.server + '>' + st.receiver); ctx.ttPointCore_(st, 0); }
  eq(order, ['0>1', '1>2', '2>3', '3>0']);
  st = ctx.ttInit_(2, 1); for (let i = 0; i < 11; i++) r = ctx.ttPointCore_(st, 0);
  assert(r.matchWon && st.last.score[0] === 11, 'one game to 11');
}

// ---------- rooms and the host-only score call ----------
{
  const { api, ctx } = make();
  ['h@x.com', 'a@x.com'].forEach(e => api.login(e, e[0].toUpperCase()));
  const room = api.createRoom('h@x.com', { type: 'tt', mode: 'CLASSIC', bestOf: 1, slots: [{ open: true }] });
  let g = ctx.must_(room.id); assert.strictEqual(g.players.length, 2); assert.strictEqual(g.settings.bestOf, 1);
  api.joinRoom('a@x.com', room.id); g = ctx.must_(room.id);
  assert.strictEqual(g.status, 'ACTIVE'); assert.strictEqual(g.state.n, 2);
  assert.throws(() => api.ttPoint('a@x.com', room.id, 1, 0), /Only the host/);
  let res = api.ttPoint('h@x.com', room.id, 1, 0); assert(res.ok);
  res = api.ttPoint('h@x.com', room.id, 1, 0); assert(!res.ok, 'the same point is not counted twice');
  for (let i = 1; i < 11; i++) res = api.ttPoint('h@x.com', room.id, 1, i);
  assert(res.matchWon); g = ctx.must_(room.id);
  assert.strictEqual(g.status, 'FINISHED'); assert(/A won 11-0/.test(g.result), g.result);
  const d = api.createRoom('h@x.com', { type: 'tt', mode: 'TEAM', bestOf: 3, slots: [{ bot: true }, { bot: true }, { bot: true }] });
  g = ctx.must_(d.id); assert.strictEqual(g.status, 'ACTIVE'); assert.strictEqual(g.players.length, 4); assert.strictEqual(g.state.bestOf, 3);
  const re = api.rematch('h@x.com', d.id); assert.strictEqual(ctx.must_(re.id).settings.bestOf, 3, 'a rematch keeps the match length');
  const rz = api.resignGame('h@x.com', d.id); assert.strictEqual(rz.game.status, 'FINISHED');
  eq(rz.game.winners.length, 2);
}

// ---------- physics: serves and returns land where they should ----------
function flight(b0) {
  const b = T.copyBall(b0), out = [];
  for (let i = 0; i < 400 && out.length < 2; i++) { const ev = []; T.adv(b, C.STEP, ev); ev.forEach(e => out.push(e.k === 'bounce' ? 'b' + e.side : e.k)); }
  return out.join(',');
}
for (const team of [0, 1]) for (const x of [-0.7, 0, 0.7]) for (const aim of [-1, 0, 1]) for (const p of [0, 0.5, 1]) {
  const y = team ? 1.75 : -1.75;
  assert.strictEqual(flight(T.serveShot({ x, y }, team, aim, p)), team ? 'b1,b0' : 'b0,b1', 'serve ' + [team, x, aim, p]);
}
let wide = 0;
for (const team of [0, 1]) {
  const d = T.dirOf(team);
  for (const bx of [-0.6, 0, 0.6]) for (const bz of [-0.05, 0.2, 0.45]) for (const off of [-0.8, 0, 0.8]) for (const vy of [0, 2, 4]) for (const vx of [-2, 0, 2]) {
    const b = T.ball(bx, -d * 1.6, bz), pad = { x: bx - off * C.REACH, y: -d * 1.6, vx: vx, vy: vy * d };
    assert(flight(T.returnShot(b, pad, team)).startsWith('b' + (1 - team)), 'a centred return lands on the other half');
  }
  const b = T.ball(0, -d * 1.6, 0.2), edge = flight(T.returnShot(b, { x: -1.15 * C.REACH, y: -d * 1.6, vx: 0, vy: 0 }, team));
  if (!edge.startsWith('b' + (1 - team))) wide++;
}
assert.strictEqual(wide, 2, 'a ball on the very edge of the paddle flies out');
{ // the net stops a low flat ball, which then drops on the hitter's side
  const b = T.ball(0, -1.0, 0.12, 0, 5, 0.3), ev = []; for (let i = 0; i < 120; i++) T.adv(b, C.STEP, ev);
  assert.strictEqual(ev[0].k, 'net'); assert(b.y < 0, 'falls back on the hitter’s side');
}

// ---------- rules ----------
function rally(n, ctl) {
  const R = T.newRally(n); const io = { ctl: ctl || (() => 'bot'), rnd: Math.random, level: 1 };
  return { R, io, run(sec) { for (let i = 0; i < sec * 120 && R.ph !== 'point'; i++) T.tick(R, C.STEP, io); return R; } };
}
{ // a serve straight onto the other half is a fault
  const { R, io } = rally(2, () => 'local');
  const b = T.ball(0, -1.5, 0.3), v = T.aimShot(b, 0, 0.8, 4); T.startServe(R, v);
  for (let i = 0; i < 240 && R.ph === 'rally'; i++) T.tick(R, C.STEP, io);
  assert.strictEqual(R.ph, 'point'); assert.strictEqual(R.wt, 1); assert(/Fault/.test(R.why), R.why);
}
{ // nobody returns: the server wins the point once the ball reaches the floor
  const { R, io } = rally(2, s => (s === 0 ? 'bot' : 'local'));
  R.pads[1].x = 1.2;   // the receiver stands far away
  for (let i = 0; i < 600 && R.ph !== 'point'; i++) T.tick(R, C.STEP, io);
  assert.strictEqual(R.wt, 0); assert.strictEqual(R.why, 'Missed the ball');
}
{ // a ball hit long goes out: point to the other side, and the receiver did not have to hit it
  const { R, io } = rally(2, () => 'local');
  R.ph = 'rally'; R.serve = false; R.hTeam = 0; R.next = 1; R.oi = 1; R.ord = [0, 1]; R.hits = 2;
  R.b = T.aimShot(T.ball(0, -1.6, 0.2), 0, 2.2, 5);   // lands beyond the far end
  for (let i = 0; i < 600 && R.ph !== 'point'; i++) T.tick(R, C.STEP, io);
  assert.strictEqual(R.wt, 1); assert.strictEqual(R.why, 'Out!');
}
{ // 2v2: partners take turns (hit order server, receiver, server's partner, receiver's partner)
  const { R, io } = rally(4), rallies = []; let cur = [];
  for (let i = 0; i < 120 * 60; i++) {
    T.tick(R, C.STEP, io); R.ev.splice(0).forEach(e => { if (e.k === 'hit') cur.push(e.seat); });
    if (R.ph === 'point') { rallies.push(cur); cur = []; T.newPoint(R, 0, 1); }
  }
  assert(rallies.length >= 3, 'several rallies');
  rallies.forEach(h => eq(h, h.map((_, i) => [0, 1, 2, 3][i % 4]), 'turns in every rally'));
  assert(rallies.some(h => h.length >= 4), 'robots keep a rally going');
}

// ---------- robots play whole matches (engine + live rally) ----------
for (const n of [2, 4]) {
  const { ctx } = make(); const st = ctx.ttInit_(n, 1), R = T.newRally(n), io = { ctl: () => 'bot', rnd: Math.random, level: 1 };
  T.newPoint(R, st.server, st.receiver);
  let hits = 0, points = 0;
  for (let i = 0; i < 120 * 60 * 30 && st.phase === 'play'; i++) {
    T.tick(R, C.STEP, io);
    R.ev.splice(0).forEach(e => { if (e.k === 'hit') hits++; if (e.k === 'point') { points++; ctx.ttPointCore_(st, e.team); } });
    if (R.ph === 'point' && R.t - R.phAt > 1) T.newPoint(R, st.server, st.receiver);
  }
  assert.strictEqual(st.phase, 'over', 'robot match finished (' + n + ' players)');
  assert(hits / points > 2, 'rallies last more than a serve and a return: ' + (hits / points).toFixed(1));
}

// ---------- host and guest over a slow link ----------
// The guest (seat 1) moves its paddle to the ball and decides its hits locally; messages take 80 ms each way.
{
  const DELAY = 0.08, R = T.newRally(2), toHost = [], toGuest = [];
  let clock = 0, L = null, guestHits = 0, accepted = 0;
  const me = { seat: 1, pad: { x: 0, y: 1.7, vx: 0, vy: 0 }, active: true };
  const io = { ctl: s => (s === 1 ? 'remote' : 'bot'), rnd: Math.random, level: 1 };
  T.newPoint(R, 0, 1);
  for (let i = 0; i < 120 * 40; i++) {
    clock += C.STEP;
    // host
    while (toHost.length && toHost[0].at <= clock) {
      const m = toHost.shift().m;
      if (m.t === 'i') { R.pads[1].x = m.x; R.pads[1].y = m.y; }
      if (m.t === 'h' && T.remoteHit(R, 1, m, clock - m.ht, io)) accepted++;
    }
    T.tick(R, C.STEP, io);
    R.ev.length = 0;
    if (R.ph === 'point' && R.t - R.phAt > 0.5) T.newPoint(R, 0, 1);
    if (i % 4 === 0) toGuest.push({ at: clock + DELAY, m: Object.assign(T.snap(R), { hc: clock }) });
    // guest: follow the ball with the paddle (it knows where its copy of the ball will cross)
    while (toGuest.length && toGuest[0].at <= clock) {
      const S = toGuest.shift().m, r = T.reconcile(L, S, clock - S.hc, me);
      if (r) { L = r.L; r.out.forEach(send); }
    }
    if (L) {
      if (L.ph === 'rally' && L.nx === 1) { const p = T.predictCross(L.b, me.pad.y, 1); if (p) me.pad.x += Math.max(-0.05, Math.min(0.05, p.x - me.pad.x)); }
      T.localStep(L, C.STEP, me).forEach(send);
    }
    if (i % 4 === 0) toHost.push({ at: clock + DELAY, m: { t: 'i', x: me.pad.x, y: me.pad.y } });
  }
  function send(e) { if (e.k === 'hit' && e.mine) { guestHits++; toHost.push({ at: clock + DELAY, m: { t: 'h', rid: L.rid, hits: e.prev, b: e.b, ht: clock } }); } }
  assert(guestHits >= 5, 'the guest returned balls: ' + guestHits);
  assert(accepted >= guestHits - 1, 'the host took the guest’s hits: ' + accepted + ' of ' + guestHits);
}
console.log('TABLE TENNIS PASS');
