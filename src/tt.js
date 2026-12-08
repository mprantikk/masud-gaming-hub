/**
 * Table tennis: physics and rally rules, shared by the match host and the guests. No screen, no network.
 *
 * World units are metres. The table top is z = 0, x runs across (-0.7625..0.7625), y along (-1.37..1.37), the net is at y = 0.
 * Team 0 plays from the y < 0 end, team 1 from the y > 0 end. Seat s is on team s % 2 (in 2v2 the partners are seats 0+2 and 1+3).
 *
 * The host runs tick() for the real rally (bots, bounces, net, out, points). A guest runs localStep() on its own copy of the
 * ball, so the ball moves smoothly between the host's updates and the guest decides its own hits at once (no lag on your shot).
 */
(function (root) {
  'use strict';
  const C = {
    HL: 1.37, HW: 0.7625, NET: 0.1525, POST: 0.15,   // half length, half width, net height, net post overhang
    G: 6.4, E: 0.86, FLOOR: -0.76,                    // gravity (a little slower than real life), table bounce, floor level
    REACH: 0.25, PAD_Z: 0.12,                          // how far from the paddle's centre a ball can still be hit
    STEP: 1 / 120, LAT: 0.5,                           // physics step; how long the host waits for a guest's hit
    YMIN: 1.42, YMAX: 2.3, XMAX: 1.3                   // where a paddle may be (|y| between YMIN and YMAX, |x| up to XMAX)
  };
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const teamOf = s => s % 2;
  const dirOf = team => (team === 0 ? 1 : -1);        // the way this team's shots travel along y
  const ball = (x, y, z, vx, vy, vz) => ({ x: x, y: y, z: z, vx: vx || 0, vy: vy || 0, vz: vz || 0 });
  const copyBall = b => ({ x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz });

  function move(b, t) { b.x += b.vx * t; b.y += b.vy * t; b.z += b.vz * t - C.G * t * t / 2; b.vz -= C.G * t; }
  /** Time until the ball comes down to height z0 (null if it never does). */
  function timeToZ(b, z0) {
    const d = b.vz * b.vz + 2 * C.G * (b.z - z0); if (d < 0) return null;
    const t = (b.vz + Math.sqrt(d)) / C.G; return t > 1e-9 ? t : null;
  }

  /** Moves the ball by dt seconds (exact flight under gravity) and reports table bounces, net hits and floor hits in ev. */
  function adv(b, dt, ev) {
    let left = dt;
    for (let guard = 0; left > 1e-9 && guard < 6; guard++) {
      let t = left, hit = '';
      if (b.z < 1e-6 && b.z > -1e-6 && b.vz < 0 && Math.abs(b.x) <= C.HW && Math.abs(b.y) <= C.HL) { t = 0; hit = 'table'; }   // landed exactly at the end of the last step
      else if (b.z >= -1e-6) {
        const tz = timeToZ(b, 0);
        if (tz !== null && tz <= t) { const x = b.x + b.vx * tz, y = b.y + b.vy * tz; if (Math.abs(x) <= C.HW && Math.abs(y) <= C.HL) { t = tz; hit = 'table'; } }
      }
      if (b.vy !== 0 && b.y * b.vy <= 0) {   // moving towards the net (or exactly on its line)
        const tn = -b.y / b.vy;
        if (tn >= 0 && tn <= t) {
          const zn = b.z + b.vz * tn - C.G * tn * tn / 2, xn = b.x + b.vx * tn;
          if (zn < C.NET && zn > -0.03 && Math.abs(xn) <= C.HW + C.POST) { t = tn; hit = 'net'; }
        }
      }
      if (!hit && b.z > C.FLOOR) { const tf = timeToZ(b, C.FLOOR); if (tf !== null && tf <= t) { t = tf; hit = 'floor'; } }
      move(b, t); left -= t;
      if (hit === 'table') { b.z = 0; b.vz = -b.vz * C.E; ev.push({ k: 'bounce', side: b.y < 0 ? 0 : 1 }); }
      else if (hit === 'net') { const back = b.vy > 0 ? -1 : 1; b.y = back * 0.012; b.vy = back * Math.abs(b.vy) * 0.12; b.vx *= 0.3; b.vz = Math.min(b.vz, 0) * 0.3; ev.push({ k: 'net' }); }
      else if (hit === 'floor') { b.z = C.FLOOR; b.vz = Math.abs(b.vz) * 0.45; b.vx *= 0.6; b.vy *= 0.6; if (b.vz < 0.35) b.vz = 0; ev.push({ k: 'floor' }); }
      if (b.z < C.FLOOR) { b.z = C.FLOOR; if (b.vz < 0) b.vz = 0; b.vx *= 0.98; b.vy *= 0.98; }
    }
  }

  // ---------------------------------------------------------------- shots
  function solve(b, tx, ty, T) { return { vx: (tx - b.x) / T, vy: (ty - b.y) / T, vz: (C.G * T * T / 2 - b.z) / T }; }
  function netZ(b, v) { if (!v.vy) return 9; const tn = -b.y / v.vy; return tn <= 0 ? 9 : b.z + v.vz * tn - C.G * tn * tn / 2; }
  /** A ball from where b is that lands on (tx, ty) at about `speed` m/s, lifted until it clears the net. */
  function aimShot(b, tx, ty, speed) {
    const d = Math.hypot(tx - b.x, ty - b.y);
    let T = clamp(d / speed, 0.3, 1.4), v = solve(b, tx, ty, T);
    for (let i = 0; i < 40 && netZ(b, v) < C.NET + 0.035; i++) { T += 0.03; v = solve(b, tx, ty, T); }
    return ball(b.x, b.y, b.z, v.vx, v.vy, v.vz);
  }
  /**
   * The return when `team`'s paddle meets ball b. Where the ball touches the paddle and a sideways swipe choose the
   * direction (a ball on the paddle's edge can fly wide); swiping towards the net adds pace and depth.
   * aim = { tx, p } (robots) skips the paddle and plays to tx with power p (0..1).
   */
  function returnShot(b, pad, team, aim) {
    const dir = dirOf(team); let tx, p;
    if (aim) { tx = aim.tx; p = clamp(aim.p, 0, 1); }
    else {
      const off = clamp((b.x - pad.x) / C.REACH, -1.2, 1.2);
      p = clamp((pad.vy * dir - 0.4) / 3.2, 0, 1);
      tx = off * 0.45 + clamp(pad.vx * 0.13, -0.4, 0.4);
      const edge = Math.abs(off) - 0.82; if (edge > 0) tx += Math.sign(off) * edge * 1.8;
    }
    return aimShot(b, tx, dir * (0.55 + 0.6 * p), 3.1 + 3.6 * p);
  }
  /** A serve from behind the server's end: it bounces on the server's half first, then on the other half. aimX -1..1, power 0..1. */
  function serveShot(pad, team, aimX, power) {
    const dir = dirOf(team), p = clamp(power || 0, 0, 1);
    const sx = clamp(pad.x, -0.85, 0.85), sy = -dir * clamp(Math.abs(pad.y), C.HL + 0.05, 1.6);
    const P2x = clamp(aimX || 0, -1, 1) * 0.55, P2y = dir * (0.7 + 0.45 * p), P1y = -dir * 0.8;
    let T2 = 0.6 - 0.12 * p, vy = 0, vz2 = 0;
    for (let i = 0; i < 30; i++, T2 += 0.03) {
      vy = (P2y - P1y) / T2; vz2 = C.G * T2 / 2;
      const tn = -P1y / vy; if (vz2 * tn - C.G * tn * tn / 2 >= C.NET + 0.04) break;
    }
    const T1 = (P1y - sy) / vy, P1x = (sx * T2 + P2x * T1) / (T1 + T2);
    const vzPre = -vz2 / C.E, vz0 = vzPre + C.G * T1, z0 = -vz0 * T1 + C.G * T1 * T1 / 2;
    return ball(sx, sy, z0, (P1x - sx) / T1, vy, vz0);
  }
  function canHit(b, pad) { return Math.abs(b.x - pad.x) <= C.REACH && b.z >= -0.12 && b.z <= 0.85; }
  /** Did the ball just pass the paddle's plane on its way to `team`'s end? */
  function crossed(prevY, b, padY, team) { const d = dirOf(team); return b.vy * d < 0 && (prevY - padY) * d > 0 && (b.y - padY) * d <= 0; }
  /** A paddle position in "my view" (my end at y < 0) kept inside the area a paddle may use. */
  function clampView(x, y) { return { x: clamp(x, -C.XMAX, C.XMAX), y: clamp(y, -C.YMAX, -C.YMIN) }; }

  // ---------------------------------------------------------------- the host's rally
  function homePad(n, s) {
    const d = -dirOf(teamOf(s)); let x = 0;
    if (n === 4) x = (s < 2 ? -0.36 : 0.36) * d;
    return { x: x, y: d * 1.72, vx: 0, vy: 0 };
  }
  function newRally(n) {
    const pads = []; for (let s = 0; s < n; s++) pads.push(homePad(n, s));
    const R = { n: n, t: 0, ph: 'serve', phAt: 0, rid: 0, srv: 0, rcv: 1, ord: [0, 1], oi: 0, next: 0, hTeam: 0, hitter: 0, hits: 0,
      b: ball(0, -1.5, 0.2), bc: [0, 0], serve: false, sb: 0, tried: false, pads: pads, pend: null, pendPt: null, wt: -1, why: '', lastHitAt: 0, ev: [], bot: [] };
    newPoint(R, 0, 1);
    return R;
  }
  /** Ready for the next point: who serves and who receives (from the score keeper). */
  function newPoint(R, srv, rcv) {
    R.rid++; R.ph = 'serve'; R.phAt = R.t; R.srv = srv; R.rcv = rcv;
    R.ord = R.n === 4 ? [srv, rcv, (srv + 2) % 4, (rcv + 2) % 4] : [srv, rcv];
    R.oi = 0; R.next = srv; R.hTeam = teamOf(srv); R.hitter = srv; R.hits = 0; R.bc = [0, 0]; R.serve = false; R.sb = 0; R.tried = false;
    R.pend = null; R.pendPt = null; R.wt = -1; R.why = '';
    holdBall(R);
  }
  function holdBall(R) {
    const p = R.pads[R.srv], d = dirOf(teamOf(R.srv));
    R.b = ball(clamp(p.x, -0.85, 0.85), p.y + d * 0.07, 0.2 + 0.05 * Math.sin(R.t * 5));
  }
  function startServe(R, b) {
    if (R.ph !== 'serve') return false;
    R.b = copyBall(b); R.ph = 'rally'; R.phAt = R.t; R.serve = true; R.sb = 0; R.hTeam = teamOf(R.srv); R.hitter = R.srv;
    R.hits = 1; R.oi = 1; R.next = R.ord[1]; R.bc = [0, 0]; R.tried = false; R.lastHitAt = R.t; R.pend = null; R.pendPt = null;
    R.ev.push({ k: 'hit', seat: R.srv, serve: true });
    return true;
  }
  function doHit(R, seat, b) {
    R.b = b; R.hits++; R.hTeam = teamOf(seat); R.hitter = seat; R.bc = [0, 0]; R.serve = false;
    R.oi = (R.oi + 1) % R.ord.length; R.next = R.ord[R.oi]; R.tried = false; R.lastHitAt = R.t; R.pend = null; R.pendPt = null;
    R.ev.push({ k: 'hit', seat: seat });
  }
  /** The rally is over. A "missed" point waits while a guest's hit may still be on its way. */
  function award(R, team, why, deferrable) {
    if (R.ph !== 'rally') return;
    if (deferrable && R.pend && team === R.hTeam) { if (!R.pendPt) R.pendPt = { team: team, why: why }; return; }
    R.ph = 'point'; R.wt = team; R.why = why; R.phAt = R.t; R.pend = null; R.pendPt = null;
    R.ev.push({ k: 'point', team: team, why: why });
  }
  function tryHit(R, s, io) {
    const p = R.pads[s];
    if (!canHit(R.b, p)) { R.ev.push({ k: 'miss', seat: s }); return false; }
    doHit(R, s, returnShot(R.b, p, teamOf(s), io.ctl(s) === 'bot' ? botAim(R, s, io) : null));
    return true;
  }
  /** One physics step of a rally with all the rules. */
  function stepRally(R, dt, io) {
    const prevY = R.b.y, ev = [];
    adv(R.b, dt, ev);
    for (let i = 0; i < ev.length && R.ph === 'rally'; i++) {
      const e = ev[i], h = R.hTeam, r = 1 - h; R.ev.push(e);
      if (e.k === 'bounce') {
        if (R.serve && R.sb === 0) { if (e.side === h) R.sb = 1; else award(R, r, 'Fault: a serve must bounce on your own side first'); }
        else if (e.side === h) award(R, r, R.serve ? 'Fault: the serve bounced twice on the server’s side' : 'The ball bounced on the hitter’s own side');
        else if (++R.bc[r] >= 2) award(R, h, 'The ball bounced twice');
      } else if (e.k === 'floor') {
        if (R.bc[r] >= 1) award(R, h, 'Missed the ball', true); else award(R, r, R.serve ? 'Fault: the serve went out' : 'Out!');
      }
    }
    if (R.ph === 'rally' && (Math.abs(R.b.y) > 4.5 || Math.abs(R.b.x) > 3.5)) { const r = 1 - R.hTeam; if (R.bc[r] >= 1) award(R, R.hTeam, 'Missed the ball', true); else award(R, r, 'Out!'); }
    if (R.ph === 'rally' && !R.tried) {
      const s = R.next, p = R.pads[s], team = teamOf(s);
      if (crossed(prevY, R.b, p.y, team)) {
        R.tried = true;
        if (R.bc[team] >= 1) { if (io.ctl(s) === 'remote') R.pend = { seat: s, at: R.t }; else tryHit(R, s, io); }
      }
    }
  }
  /**
   * The host's clock tick. io = { ctl(seat) -> 'local' | 'remote' | 'bot', rnd() -> 0..1 }.
   * 'local' paddles are moved by the host's own player, 'remote' ones by guests (they send their hits), 'bot' ones here.
   */
  function tick(R, dt, io) {
    R.t += dt;
    for (let s = 0; s < R.n; s++) if (io.ctl(s) === 'bot') botMove(R, s, dt, io);
    if (R.ph === 'serve') {
      holdBall(R);
      const c = io.ctl(R.srv), wait = R.t - R.phAt;
      if ((c === 'bot' && wait > 0.9) || (c === 'local' && wait > 9) || (c === 'remote' && wait > 12)) startServe(R, botServe(R, io));
    } else if (R.ph === 'rally') {
      stepRally(R, dt, io);
      if (R.ph === 'rally' && R.pend) {
        const late = R.t - R.pend.at;
        if ((R.pendPt && late > C.LAT) || late > 3) { const pp = R.pendPt || { team: R.hTeam, why: 'Missed the ball' }; R.pend = null; R.pendPt = null; award(R, pp.team, pp.why); }
      }
    }
  }
  /** Runs the rally forward by `age` seconds without moving any paddle (used after a guest's late message). */
  function fastForward(R, age, io) { let left = clamp(age, 0, 0.35); while (left > 1e-6 && R.ph === 'rally') { const h = Math.min(C.STEP, left); stepRally(R, h, io); left -= h; } }
  /** A guest says it hit the ball (m = { rid, hits, b }). age = how old the message is in seconds. */
  function remoteHit(R, seat, m, age, io) {
    if (R.ph !== 'rally' || R.next !== seat || m.rid !== R.rid || m.hits !== R.hits || !Array.isArray(m.b)) return false;
    doHit(R, seat, ball.apply(null, m.b)); fastForward(R, age, io); return true;
  }
  function remoteServe(R, seat, m, age, io) {
    if (R.ph !== 'serve' || R.srv !== seat || m.rid !== R.rid || !Array.isArray(m.b)) return false;
    startServe(R, ball.apply(null, m.b)); fastForward(R, age, io); return true;
  }

  // ---------------------------------------------------------------- robots
  function predictCross(b0, planeY, team) {
    const b = copyBall(b0), ev = [];
    for (let i = 0; i < 300; i++) { const py = b.y; adv(b, C.STEP, ev); if (crossed(py, b, planeY, team)) return { x: b.x, z: b.z }; if (b.z <= C.FLOOR) return null; }
    return null;
  }
  function botMove(R, s, dt, io) {
    const p = R.pads[s], team = teamOf(s), home = homePad(R.n, s);
    const bt = R.bot[s] || (R.bot[s] = { key: '', err: 0, react: 0.15, pred: null });
    let tx = home.x;
    if (R.ph === 'rally' && R.next === s && R.hTeam !== team) {
      const key = R.rid + ':' + R.hits;
      if (bt.key !== key) {   // a robot reads the ball a little late and sometimes badly: that is how it loses points
        const lvl = io.level || 1;
        bt.key = key; bt.react = 0.1 + io.rnd() * 0.16 / lvl; bt.err = (io.rnd() - 0.5) * 0.3;
        if (io.rnd() < 0.16 / lvl) bt.err += (io.rnd() < 0.5 ? -1 : 1) * (0.2 + io.rnd() * 0.15);
        bt.pred = predictCross(R.b, p.y, team);
      }
      tx = R.t - R.lastHitAt > bt.react && bt.pred ? bt.pred.x + bt.err : p.x;
    } else if (R.ph === 'rally' && R.n === 4 && R.next === s) tx = R.b.x * 0.6;   // my turn next: get behind the ball
    const sp = 2.1 * (io.level || 1), mx = clamp(tx - p.x, -sp * dt, sp * dt), my = clamp(home.y - p.y, -1.2 * dt, 1.2 * dt);
    p.x += mx; p.y += my; p.vx = mx / dt; p.vy = my / dt;
  }
  function botAim(R, s, io) {
    const smash = R.b.z > 0.3 && io.rnd() < 0.5;
    return { tx: (io.rnd() * 2 - 1) * 0.62, p: smash ? 0.75 + io.rnd() * 0.25 : 0.15 + io.rnd() * 0.55 };
  }
  function botServe(R, io) { return serveShot(R.pads[R.srv], teamOf(R.srv), io.rnd() * 2 - 1, io.rnd() * 0.6); }

  // ---------------------------------------------------------------- guests
  const r4 = v => Math.round(v * 1e4) / 1e4;
  /** What the host sends to the guests (about 30 times a second). */
  function snap(R) {
    const b = R.b;
    return { ph: R.ph, rid: R.rid, hits: R.hits, nx: R.next, srv: R.srv, hm: R.hTeam, bc: R.bc.slice(), sv: R.serve ? 1 : 0, sb: R.sb,
      b: [r4(b.x), r4(b.y), r4(b.z), r4(b.vx), r4(b.vy), r4(b.vz)], p: R.pads.map(p => [r4(p.x), r4(p.y)]), wt: R.wt, why: R.why };
  }
  function fromSnap(S) {
    return { ph: S.ph, rid: S.rid, hits: S.hits, nx: S.nx, srv: S.srv, hm: S.hm, bc: (S.bc || [0, 0]).slice(), sv: S.sv, sb: S.sb,
      b: ball.apply(null, S.b), tried: false, wt: S.wt, why: S.why, pads: (S.p || []).map(q => ({ x: q[0], y: q[1], vx: 0, vy: 0 })) };
  }
  /**
   * A guest moves its copy of the ball. me = { seat, pad, active } (active: I control my paddle now).
   * When the ball reaches my paddle and it is my shot, I decide the hit here and return { k:'hit', b, prev } to send to the host.
   */
  function localStep(L, dt, me) {
    const out = [];
    if (L.ph === 'serve') { const p = me && me.seat === L.srv && me.pad ? me.pad : L.pads[L.srv]; if (p) { const d = dirOf(teamOf(L.srv)); L.b = ball(clamp(p.x, -0.85, 0.85), p.y + d * 0.07, 0.2); } return out; }
    if (L.ph !== 'rally' && L.ph !== 'point') return out;
    const ev = [];
    for (let left = dt; left > 1e-9;) {
      const h = Math.min(C.STEP, left), py = L.b.y; left -= h; ev.length = 0;
      adv(L.b, h, ev);
      for (let i = 0; i < ev.length; i++) {
        const e = ev[i]; out.push(e);
        if (e.k === 'bounce' && L.ph === 'rally') { if (L.sv && L.sb === 0 && e.side === L.hm) L.sb = 1; else if (e.side !== L.hm) L.bc[e.side]++; }
      }
      if (L.ph === 'rally' && me && me.active && L.nx === me.seat && !L.tried) {
        const team = teamOf(me.seat);
        if (crossed(py, L.b, me.pad.y, team)) {
          L.tried = true;
          if (L.bc[team] >= 1 && canHit(L.b, me.pad)) {
            L.b = returnShot(L.b, me.pad, team); L.hits++; L.hm = team; L.bc = [0, 0]; L.sv = 0; L.nx = -1; L.tried = false;
            out.push({ k: 'hit', seat: me.seat, mine: true, prev: L.hits - 1, b: [L.b.x, L.b.y, L.b.z, L.b.vx, L.b.vy, L.b.vz] });
          } else out.push({ k: 'miss', seat: me.seat, mine: true });
        }
      }
    }
    return out;
  }
  /** My serve as a guest: returns the ball to send to the host (or null if it is not my serve). */
  function localServe(L, me, aimX, power) {
    if (L.ph !== 'serve' || L.srv !== me.seat) return null;
    const team = teamOf(me.seat), b = serveShot(me.pad, team, aimX, power);
    L.ph = 'rally'; L.b = b; L.sv = 1; L.sb = 0; L.hm = team; L.hits = 1; L.bc = [0, 0]; L.nx = -1; L.tried = false;
    return [b.x, b.y, b.z, b.vx, b.vy, b.vz];
  }
  /**
   * A new update from the host, `age` seconds old. Returns the guest's new copy (moved forward to "now") and the events
   * that happened on the way, or null to keep the current copy (I hit the ball and the host has not seen it yet).
   */
  function reconcile(L, S, age, me) {
    if (L && L.rid === S.rid && L.ph === 'rally' && S.hits < L.hits && !L.stale) return null;
    const X = fromSnap(S);
    if (L && L.rid === S.rid && L.hits === S.hits && L.tried) X.tried = true;
    const out = localStep(X, clamp(age, 0, 0.4), me);
    return { L: X, out: out };
  }

  const api = { C: C, teamOf: teamOf, dirOf: dirOf, ball: ball, copyBall: copyBall, adv: adv, aimShot: aimShot, returnShot: returnShot, serveShot: serveShot,
    canHit: canHit, crossed: crossed, clampView: clampView, homePad: homePad, newRally: newRally, newPoint: newPoint, holdBall: holdBall,
    startServe: startServe, tick: tick, stepRally: stepRally, remoteHit: remoteHit, remoteServe: remoteServe, predictCross: predictCross,
    botServe: botServe, snap: snap, fromSnap: fromSnap, localStep: localStep, localServe: localServe, reconcile: reconcile };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.TTPhys = api;
})(typeof window !== 'undefined' ? window : this);
