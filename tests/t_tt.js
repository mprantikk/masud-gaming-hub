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
  st = ctx.ttInit_(4, 3); const order = [];
  for (let i = 0; i < 8; i++) { if (i % 2 === 0) order.push(st.server + '>' + st.receiver); ctx.ttPointCore_(st, i % 2); }
  eq(order, ['0>1', '1>2', '2>3', '3>0'], 'A>X, X>B, B>Y, Y>A');
  // the next game: the other pair serves first, and its server receives from the player who served to them (A)
  st = ctx.ttInit_(4, 3); for (let i = 0; i < 11; i++) ctx.ttPointCore_(st, 0);
  assert.strictEqual(st.gi, 1); eq([st.server, st.receiver], [1, 0], 'game 2: X serves to A');
  const g2 = []; for (let i = 0; i < 8; i++) { if (i % 2 === 0) g2.push(st.server + '>' + st.receiver); ctx.ttPointCore_(st, i % 2); }
  eq(g2, ['1>0', '0>3', '3>2', '2>1']);
  // deciding game: at 5 the pair due to receive changes its order of receiving (ends change too)
  st = ctx.ttInit_(4, 3); st.gi = 2; st.games = [1, 1]; st.ord = [0, 1, 2, 3]; ctx.ttServe_(st);
  let rr; for (let i = 0; i < 5; i++) rr = ctx.ttPointCore_(st, 0);
  assert(rr.ends && st.swapped, 'ends change at 5 in the deciding game');
  eq([st.server, st.receiver], [2, 1], 'B now serves to X instead of Y');
  const dg = []; for (let i = 0; i < 6; i++) { dg.push(st.server + '>' + st.receiver); ctx.ttPointCore_(st, 1); }
  eq(dg, ['2>1', '1>0', '1>0', '0>3', '0>3', '3>2'], 'the new order goes on');
  assert(!ctx.ttPointCore_(st, 1).ends, 'only once');
  // singles: ends change after a game and at 5 in the deciding game; best of 7 is allowed
  st = ctx.ttInit_(2, 7); assert.strictEqual(st.bestOf, 7);
  for (let i = 0; i < 10; i++) ctx.ttPointCore_(st, 0); assert(ctx.ttPointCore_(st, 0).ends, 'ends change after a game');
  for (let i = 0; i < 4; i++) assert(!ctx.ttPointCore_(st, 1).ends);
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
  assert.strictEqual(g.settings.level, 2, 'robots are medium unless chosen');
  const hard = api.createRoom('h@x.com', { type: 'tt', mode: 'CLASSIC', level: 3, slots: [{ bot: true }] }); assert.strictEqual(ctx.must_(hard.id).settings.level, 3);
  assert.strictEqual(ctx.must_(api.rematch('h@x.com', hard.id).id).settings.level, 3, 'a rematch keeps the robot level');
  const re = api.rematch('h@x.com', d.id); assert.strictEqual(ctx.must_(re.id).settings.bestOf, 3, 'a rematch keeps the match length');
  const rz = api.resignGame('h@x.com', d.id); assert.strictEqual(rz.game.status, 'FINISHED');
  // the friend asks for a rematch: the match still lives on the host's device, so the host keeps the score there
  const fr = api.rematch('a@x.com', room.id), fg = ctx.must_(fr.id);
  assert.strictEqual(fg.createdBy, 'h@x.com', 'the host stays the host in a rematch the friend asked for');
  assert.strictEqual(fg.status, 'ACTIVE', 'a rematch starts at once: nobody has to accept');
  assert.strictEqual(ctx.must_(room.id).settings.next, fr.id, 'the old match points to it (the other screen moves on)');
  assert.strictEqual(api.rematch('h@x.com', room.id).id, fr.id, 'both asking: one rematch, not two');
  assert(api.ttPoint('h@x.com', fr.id, 0, 0).ok, 'the host’s points count in the rematch');
  assert.throws(() => api.ttPoint('a@x.com', fr.id, 1, 1), /Only the host/);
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

// ---------- spin and backhand ----------
{
  const land = b0 => { const b = T.copyBall(b0); for (let i = 0; i < 400; i++) { const ev = []; T.adv(b, C.STEP, ev); if (ev.length) return { b, e: ev[0] }; } return null; };
  // the same throw: topspin dips sooner, backspin floats further
  const top = land(T.ball(0, -1.6, 0.3, 0, 4, 1, 0.8)), flat = land(T.ball(0, -1.6, 0.3, 0, 4, 1)), back = land(T.ball(0, -1.6, 0.3, 0, 4, 1, -0.8));
  assert(top.b.y < flat.b.y && flat.b.y < back.b.y, 'topspin dips, backspin floats');
  // after the bounce topspin runs on faster, backspin checks up
  const after = ts => { const b = T.ball(0, 0.2, 0.001, 0, 4, -1, ts); T.adv(b, 0.01, []); return b.vy; };
  assert(after(0.8) > after(0) && after(0) > after(-0.8), 'topspin kicks on, backspin slows');
  // sidespin curves the ball
  const side = land(T.ball(0, -1.6, 0.3, 0, 4, 1, 0, 0.8)); assert(side.b.x > 0.05, 'sidespin curves: ' + side.b.x);
  // aimShot still lands where it aims, whatever the spin
  for (const ts of [-0.9, 0, 0.9]) for (const ss of [-0.8, 0, 0.8]) {
    const r = land(T.aimShot(T.ball(0.2, -1.6, 0.2), -0.3, 0.9, 4, ts, ss));
    assert(r.e.k === 'bounce' && Math.abs(r.b.x + 0.3) < 0.02 && Math.abs(r.b.y - 0.9) < 0.02, 'aims true with spin ' + [ts, ss]);
  }
  // spin serves still bounce on the server's side, then the other side
  for (const team of [0, 1]) for (const x of [-0.7, 0.7]) for (const aim of [-1, 1]) for (const p of [0, 1]) for (const ts of [-0.9, 0, 0.9]) for (const ss of [-0.8, 0.8]) {
    const y = team ? 1.75 : -1.75, b = T.serveShot({ x, y }, team, aim, p, ts, ss);
    assert(b.z > 0.05, 'served from above the table');
    assert.strictEqual(flight(b), team ? 'b1,b0' : 'b0,b1', 'spin serve ' + [team, x, aim, p, ts, ss]);
  }
  // swipes: forward = topspin drive, back = chop (backspin), still = block; all land
  for (const team of [0, 1]) {
    const d = T.dirOf(team), b = T.ball(0, -d * 1.6, 0.15);
    const drive = T.returnShot(b, { x: -0.1 * d, y: -d * 1.6, vx: 0, vy: 3 * d }, team);
    const chop = T.returnShot(b, { x: 0.1 * d, y: -d * 1.6, vx: 0, vy: -2.5 * d }, team);
    const block = T.returnShot(b, { x: 0.1 * d, y: -d * 1.6, vx: 0, vy: 0 }, team);
    assert(drive.ts > 0.5 && chop.ts < -0.5 && Math.abs(block.ts) < 0.2, 'spin from the swipe');
    for (const s of [drive, chop, block]) assert(flight(s).startsWith('b' + (1 - team)), 'lands on the other half');
    assert(!drive.bh && T.shotName(drive) === 'Topspin', T.shotName(drive));
    // the ball on my left is a backhand (my left is -x for team 0, +x for team 1 in world terms)
    const bhChop = T.returnShot(b, { x: 0.12 * d, y: -d * 1.6, vx: 0, vy: -2.5 * d }, team);
    const fhChop = T.returnShot(b, { x: -0.12 * d, y: -d * 1.6, vx: 0, vy: -2.5 * d }, team);
    assert(bhChop.bh === 1 && fhChop.bh === 0, 'backhand side');
    assert(bhChop.ts < fhChop.ts, 'a backhand chop cuts more');
    assert.strictEqual(T.shotName(bhChop), 'Backhand chop');
    // a smash: hard forward swipe on a high ball
    const sm = T.returnShot(T.ball(0, -d * 1.6, 0.45), { x: -0.05 * d, y: -d * 1.6, vx: 0, vy: 4 * d }, team);
    assert.strictEqual(T.shotName(sm), 'Smash');
    // a heavy chop that you just block goes into the net; lift it with a forward swipe and it goes over
    const cut = T.ball(0, -d * 1.6, 0.05, 0, 0, 0, -0.6);
    const blocked = flight(T.returnShot(cut, { x: -0.05 * d, y: -d * 1.6, vx: 0, vy: 0 }, team)).split(',')[0];
    assert(blocked === 'net' || blocked === 'b' + team, 'a block drops it into the net / on my own side: ' + blocked);
    assert(flight(T.returnShot(cut, { x: -0.05 * d, y: -d * 1.6, vx: 0, vy: 2.5 * d }, team)).startsWith('b' + (1 - team)), 'lifted over');
  }
  // a swipe makes the serve's spin
  const sw = T.serveFromSwipe(0, 2); assert(sw.ts > 0 && sw.pow > 0.5);
  assert(T.serveFromSwipe(0, -1.5).ts < 0); assert(T.serveFromSwipe(2, 0).ss > 0); eq(T.serveFromSwipe(0, 0), { aim: 0, pow: 0, ts: 0, ss: 0 });
  // the ball keeps its spin over the wire
  const arr = T.ballArr(T.ball(1, 2, 3, 4, 5, 6, -0.5, 0.25, 1, 1)); eq(T.copyBall(T.ball.apply(null, arr)), { x: 1, y: 2, z: 3, vx: 4, vy: 5, vz: 6, ts: -0.5, ss: 0.25, bh: 1, sm: 1 });
}

// ---------- rules ----------
function rally(n, ctl) {
  const R = T.newRally(n); const io = { ctl: ctl || (() => 'bot'), rnd: Math.random, level: 2 };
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

// ---------- doubles serve, lets, out-of-turn hits, the toss ----------
{
  const run = (R, io, sec) => { for (let i = 0; i < sec * 120 && R.ph === 'rally'; i++) T.tick(R, C.STEP, io); return R; };
  const local = { ctl: () => 'local', rnd: Math.random, level: 2 };
  // robots' doubles serves are always diagonal and legal
  for (let k = 0; k < 40; k++) {
    const R = T.newRally(4), srv = k % 4; T.newPoint(R, srv, (srv + 1) % 4);
    T.startServe(R, T.botServe(R, { rnd: Math.random, level: 3 }));
    const io = { ctl: s => (s === srv ? 'bot' : 'local'), rnd: Math.random, level: 2 };
    R.pads.forEach((p, s) => { if (s !== srv) p.x = 3; });   // nobody returns it
    run(R, io, 4);
    assert.strictEqual(R.wt, T.teamOf(srv), 'serve ' + k + ': ' + R.why);
  }
  // a doubles serve straight down the line lands in the receiver's left half: fault
  {
    const R = T.newRally(4); T.newPoint(R, 0, 1);
    T.startServe(R, T.serveShot({ x: 0.5, y: -1.75 }, 0, 1, 0.3));   // a singles serve to the same side
    run(R, local, 4);
    assert.strictEqual(R.wt, 1); assert(/right half/.test(R.why), R.why);
    const S = T.newRally(4); T.newPoint(S, 0, 1);
    T.startServe(S, T.serveShot({ x: -0.5, y: -1.75 }, 0, -1, 0.3));   // from the server's left half
    run(S, local, 4); assert.strictEqual(S.wt, 1); assert(/your right half/.test(S.why), S.why);
  }
  // a serve that clips the net and lands right is a let: no point, the same player serves again
  for (const dbl of [false, true]) {
    const n = dbl ? 4 : 2, R = T.newRally(n); T.newPoint(R, 0, 1); R.pads.forEach((p, s) => { if (s) p.x = 3; });
    const x = dbl ? 0.25 : 0, vx = dbl ? -1.6 : 0;   // doubles: from the right half towards the receiver's right half
    T.startServe(R, T.ball(x, -0.4, 0.05, vx, 4, 1.245)); R.sb = 1;   // after its first bounce, it meets the top 1 cm of the net
    const seen = []; for (let i = 0; i < 480 && R.ph === 'rally'; i++) { T.tick(R, C.STEP, local); R.ev.splice(0).forEach(e => seen.push(e.k)); }
    assert(seen.includes('clip'), 'it clipped the net: ' + seen);
    assert.strictEqual(R.wt, -1, (dbl ? 'doubles ' : '') + 'let: ' + R.why); assert(/Let/.test(R.why));
    // and a clipped serve that lands in the wrong half is still a fault
    if (dbl) {
      const S = T.newRally(4); T.newPoint(S, 0, 1); S.pads.forEach((p, s) => { if (s) p.x = 3; });
      T.startServe(S, T.ball(0.25, -0.4, 0.05, 0.8, 4, 1.245)); S.sb = 1;
      for (let i = 0; i < 480 && S.ph === 'rally'; i++) T.tick(S, C.STEP, local);
      assert.strictEqual(S.wt, 1, S.why); assert(/right half/.test(S.why));
    }
  }
  { // a ball in a rally that clips the net rolls over and play goes on
    const b = T.ball(0, -1.0, 0.2, 0, 3.5, 0.08), ev = []; let y = 0;
    const c = T.copyBall(b); for (let i = 0; i < 100; i++) T.adv(c, C.STEP, ev);
    assert(ev.some(e => e.k === 'clip') || ev.some(e => e.k === 'net'));
  }
  // out of turn: the partner standing nearer the net touches the ball on their partner's shot
  {
    const R = T.newRally(4); T.newPoint(R, 0, 1);
    R.ph = 'rally'; R.serve = false; R.hTeam = 0; R.hitter = 0; R.hits = 2; R.ord = [0, 1, 2, 3]; R.oi = 1; R.next = 1;
    R.b = T.aimShot(T.ball(0.2, -1.6, 0.2), -0.3, 0.9, 4);
    const pr = T.predictCross(R.b, 1.5, 1);
    R.pads[3].x = pr.x; R.pads[3].y = 1.5;    // Y stands in the way, nearer the net
    R.pads[1].x = -1.2; R.pads[1].y = 1.9;    // X, whose shot it is, is behind
    run(R, local, 3);
    assert.strictEqual(R.wt, 0); assert(/Out of turn/.test(R.why), R.why);
    // the right player nearer the net plays it: no fault, even with the partner behind in line
    const S = T.newRally(4); T.newPoint(S, 0, 1);
    S.ph = 'rally'; S.serve = false; S.hTeam = 0; S.hitter = 0; S.hits = 2; S.ord = [0, 1, 2, 3]; S.oi = 1; S.next = 1;
    S.b = T.copyBall(R.b.y ? T.aimShot(T.ball(0.2, -1.6, 0.2), -0.3, 0.9, 4) : R.b);
    const ps = T.predictCross(S.b, 1.5, 1);
    S.pads[1].x = ps.x; S.pads[1].y = 1.5; S.pads[3].x = ps.x; S.pads[3].y = 1.9;
    for (let i = 0; i < 120 && S.hits === 2; i++) T.tick(S, C.STEP, local);
    assert.strictEqual(S.hits, 3, 'X hit it'); assert.strictEqual(S.ph, 'rally');
  }
  // the toss: the ball goes up more than 16 cm from the palm, and the serve follows as it comes down
  {
    const R = T.newRally(2); T.newPoint(R, 0, 1);
    const b = T.serveShot(R.pads[0], 0, 0, 0.3); assert(T.beginToss(R, b));
    let top = 0, t0 = R.t;
    for (let i = 0; i < 240 && R.ph === 'serve'; i++) { T.tick(R, C.STEP, local); top = Math.max(top, R.b.z); }
    assert.strictEqual(R.ph, 'rally', 'served'); assert(top - 0.12 >= 0.16, 'tossed ' + (top - 0.12).toFixed(2) + ' m');
    const tt = R.t - t0; assert(Math.abs(tt - T.tossTime(b.z)) < 0.02, 'served as the ball comes down');
  }
  // a guest's toss: the serve is sent once the ball comes down
  {
    const L = T.fromSnap(T.snap(T.newRally(2))), me = { seat: 0, pad: { x: 0.2, y: -1.72, vx: 0, vy: 0 }, active: true };
    assert(T.localToss(L, me, 0, 0.4, 0.3, 0)); let out = [];
    for (let i = 0; i < 120 && !out.length; i++) out = T.localStep(L, C.STEP, me).filter(e => e.k === 'served');
    assert(out.length === 1 && L.ph === 'rally' && Array.isArray(out[0].b));
  }
}

// ---------- robots play whole matches (engine + live rally) ----------
for (const n of [2, 4]) {
  const { ctx } = make(); const st = ctx.ttInit_(n, 1), R = T.newRally(n), io = { ctl: () => 'bot', rnd: Math.random, level: 2 };
  T.newPoint(R, st.server, st.receiver);
  let hits = 0, points = 0, outOfTurn = 0;
  for (let i = 0; i < 120 * 60 * 30 && st.phase === 'play'; i++) {
    T.tick(R, C.STEP, io);
    R.ev.splice(0).forEach(e => { if (e.k === 'hit') hits++; if (e.k === 'point') { if (/Out of turn/.test(e.why)) outOfTurn++; if (e.team === -1) return; points++; ctx.ttPointCore_(st, e.team); } });
    if (R.ph === 'point' && R.t - R.phAt > 1) T.newPoint(R, st.server, st.receiver);
  }
  assert.strictEqual(st.phase, 'over', 'robot match finished (' + n + ' players)');
  assert(outOfTurn <= 1, 'robot partners keep out of the way: ' + outOfTurn);
  assert(hits / points > 2, 'rallies last more than a serve and a return: ' + (hits / points).toFixed(1));
}

// ---------- robot levels: hard beats easy ----------
{
  let hardWins = 0, total = 0;
  for (let m = 0; m < 6; m++) {
    const R = T.newRally(2), hard = m % 2, io = { ctl: () => 'bot', rnd: Math.random, levelOf: s => (s === hard ? 3 : 1) };
    let srv = 0;
    T.newPoint(R, srv, 1);
    for (let i = 0; i < 120 * 60 * 10 && total < (m + 1) * 20; i++) {
      T.tick(R, C.STEP, io);
      R.ev.splice(0).forEach(e => { if (e.k === 'point' && e.team !== -1) { total++; if (e.team === hard) hardWins++; } });
      if (R.ph === 'point' && R.t - R.phAt > 0.3) { srv = 1 - srv; T.newPoint(R, srv, 1 - srv); }
    }
  }
  assert(hardWins / total > 0.6, 'hard robots win most points against easy ones: ' + hardWins + '/' + total);
}

// ---------- host and guest over a slow link ----------
// The guest (seat 1) moves its paddle to the ball and decides its hits locally; messages take 80 ms each way.
{
  const DELAY = 0.08, R = T.newRally(2), toHost = [], toGuest = [];
  let clock = 0, L = null, guestHits = 0, accepted = 0;
  const me = { seat: 1, pad: { x: 0, y: 1.7, vx: 0, vy: 0 }, active: true };
  const io = { ctl: s => (s === 1 ? 'remote' : 'bot'), rnd: Math.random, level: 2 };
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
// ---------- a hard push (smash) is not a miss: the paddle may move past the ball in one frame ----------
{
  const io = { ctl: s => (s === 0 ? 'local' : 'bot'), rnd: () => 0.5 };
  for (const push of [2, 3, 4, 6]) for (const z of [0.3, 0.45]) {
    const R = T.newRally(2);
    R.ph = 'rally'; R.serve = false; R.hTeam = 1; R.hitter = 1; R.hits = 2; R.oi = 1; R.next = 0; R.bc = [1, 0];
    R.b = T.ball(0.1, -1.1, z, 0, -4.2, 0.6, 0.3, 0); R.pads[1] = { x: 0, y: 1.8, vx: 0, vy: 0 };
    const p = R.pads[0]; p.x = 0.1; p.y = -2.25; R.ev = [];
    let hit = null, landed = null;
    for (let f = 0; f < 200 && R.ph === 'rally' && landed == null; f++) {
      if (!hit) { p.y = Math.min(-C.YMIN, p.y + push / 60); p.vy = push; } else p.vy = 0;
      T.tick(R, C.STEP, io); T.tick(R, C.STEP, io);
      R.ev.forEach(e => { if (e.k === 'hit' && e.seat === 0) hit = T.copyBall(R.b); if (hit && e.k === 'bounce') landed = e.side; }); R.ev = [];
    }
    assert(hit, 'push ' + push + ' z ' + z + ': hit, not ' + R.why);
    assert.strictEqual(landed, 1, 'push ' + push + ': the shot lands on the other side');
    if (push >= 3) assert(hit.sm, 'a hard push on a high ball is a smash');
    // a guest's own copy of the rally decides the same
    const L = { ph: 'rally', rid: 1, hits: 2, nx: 0, srv: 1, hm: 1, bc: [1, 0], sv: 0, sb: 0, b: T.ball(0.1, -1.1, z, 0, -4.2, 0.6, 0.3, 0), tried: false, pads: [] };
    const me = { seat: 0, active: true, pad: { x: 0.1, y: -2.25, vx: 0, vy: push } };
    let gh = null;
    for (let f = 0; f < 90 && !gh; f++) { me.pad.y = Math.min(-C.YMIN, me.pad.y + push / 60); T.localStep(L, 1 / 60, me).forEach(e => { if (e.k === 'hit' || e.k === 'whiff') gh = e.k; }); }
    assert.strictEqual(gh, 'hit', 'guest push ' + push);
  }
}
// ---------- a high ball that goes over the paddle can still be hit after pulling back; sideways sweeps smash ----------
{
  const io = { ctl: s => (s === 0 ? 'local' : 'bot'), rnd: () => 0.5 };
  const setup = b => { const R = T.newRally(2); R.ph = 'rally'; R.serve = false; R.hTeam = 1; R.hitter = 1; R.hits = 2; R.oi = 1; R.next = 0; R.bc = [1, 0]; R.b = b; R.pads[1] = { x: 0, y: 1.8, vx: 0, vy: 0 }; R.ev = []; return R; };
  const play = (R, move) => {
    const p = R.pads[0]; let hit = null, landed = null, t = 0;
    for (let f = 0; f < 240 && R.ph === 'rally' && landed == null; f++, t += 1 / 60) {
      if (!hit) move(p, t);
      T.tick(R, C.STEP, io); T.tick(R, C.STEP, io);
      R.ev.forEach(e => { if (e.k === 'hit' && e.seat === 0) hit = T.copyBall(R.b); else if (hit && e.k === 'bounce') landed = e.side; }); R.ev = [];
    }
    return { hit: hit, landed: landed, why: R.why };
  };
  let r = play(setup(T.ball(0.05, -0.6, 0.02, 0, -2.2, 3.6, 0, 0)), (p, t) => {
    if (t === 0) { p.x = 0.05; p.y = -1.5; }
    if (t < 0.35) { p.y = Math.max(-C.YMAX, p.y - 3 / 60); p.vy = -3; } else { p.y = Math.min(-C.YMIN, p.y + 3 / 60); p.vy = 3; }
  });
  assert(r.hit && r.hit.sm && r.landed === 1, 'hanging ball: pull back, then smash it: ' + r.why);
  for (const dx of [1, -1]) for (const vx of [5, 8, 10]) {
    r = play(setup(T.ball(0, -1.1, 0.35, 0, -4.2, 0.6, 0.3, 0)), (p, t) => {
      if (t === 0) { p.x = -dx * vx * 0.15; p.y = -1.75; }
      p.x = Math.max(-C.XMAX, Math.min(C.XMAX, p.x + dx * vx / 60)); p.vx = dx * vx; p.y = Math.min(-C.YMIN, p.y + 1 / 60); p.vy = 1;
    });
    assert(r.hit && r.hit.sm && r.landed === 1, 'sweep ' + dx + ' at ' + vx + ' m/s: a smash on the table, not ' + r.why);
  }
  // the guest's copy: a ball out of reach is not a miss yet
  const L = { ph: 'rally', rid: 1, hits: 2, nx: 0, srv: 1, hm: 1, bc: [1, 0], sv: 0, sb: 0, b: T.ball(0.05, -0.6, 0.02, 0, -2.2, 3.6, 0, 0), tried: false, pads: [] };
  const me = { seat: 0, active: true, pad: { x: 0.05, y: -1.5, vx: 0, vy: 0 } };
  let gh = null, whiffs = 0;
  for (let f = 0; f < 120 && !gh; f++) {
    const t = f / 60;
    if (t < 0.35) { me.pad.y = Math.max(-C.YMAX, me.pad.y - 3 / 60); me.pad.vy = -3; } else { me.pad.y = Math.min(-C.YMIN, me.pad.y + 3 / 60); me.pad.vy = 3; }
    T.localStep(L, 1 / 60, me).forEach(e => { if (e.k === 'hit') gh = e; if (e.k === 'whiff') whiffs++; });
  }
  assert(gh && whiffs <= 1, 'guest: pulled back and hit the hanging ball');
}
console.log('TABLE TENNIS PASS');
