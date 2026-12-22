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
    REACH: 0.25, PAD_Z: 0.12, TOP: 1.25,               // how far from the paddle's centre a ball can still be hit; how high
    STEP: 1 / 120, LAT: 0.5,                           // physics step; how long the host waits for a guest's hit
    YMIN: 1.42, YMAX: 2.3, XMAX: 1.3                   // where a paddle may be (|y| between YMIN and YMAX, |x| up to XMAX)
  };
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const teamOf = s => s % 2;
  const dirOf = team => (team === 0 ? 1 : -1);        // the way this team's shots travel along y
  // ts: topspin (+) / backspin (-), -1..1, relative to the way the ball travels. ss: sidespin, -1..1, curves the ball along +x.
  // bh / sm: the last hit was a backhand / a smash (only for the label on screen).
  const ball = (x, y, z, vx, vy, vz, ts, ss, bh, sm) => ({ x: x, y: y, z: z, vx: vx || 0, vy: vy || 0, vz: vz || 0, ts: ts || 0, ss: ss || 0, bh: bh ? 1 : 0, sm: sm ? 1 : 0 });
  const copyBall = b => ({ x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz, ts: b.ts || 0, ss: b.ss || 0, bh: b.bh || 0, sm: b.sm || 0 });
  /** The ball as an array (for messages) and back: ball.apply(null, arr). */
  const r4 = v => Math.round(v * 1e4) / 1e4;
  const ballArr = b => [r4(b.x), r4(b.y), r4(b.z), r4(b.vx), r4(b.vy), r4(b.vz), r4(b.ts || 0), r4(b.ss || 0), b.bh ? 1 : 0, b.sm ? 1 : 0];
  const KS = 1.4;                                                       // sideways pull of full sidespin (m/s²)
  /** Topspin pulls the ball down sooner (it dips), backspin holds it up (it floats). */
  const gOf = ts => C.G + (ts > 0 ? 2.6 * ts : 1.8 * ts);
  const gEff = b => gOf(b.ts || 0), axOf = b => KS * (b.ss || 0);

  function move(b, t) {
    const g = gEff(b), a = axOf(b);
    b.x += b.vx * t + a * t * t / 2; b.vx += a * t;
    b.y += b.vy * t; b.z += b.vz * t - g * t * t / 2; b.vz -= g * t;
  }
  /** Time until the ball comes down to height z0 (null if it never does). */
  function timeToZ(b, z0) {
    const g = gEff(b), d = b.vz * b.vz + 2 * g * (b.z - z0); if (d < 0) return null;
    const t = (b.vz + Math.sqrt(d)) / g; return t > 1e-9 ? t : null;
  }
  /** What a table bounce does: topspin kicks forward and low, backspin checks up; sidespin kicks sideways. Spin wears off. */
  function bounce(b) {
    const ts = b.ts || 0;
    b.z = 0; b.vz = -b.vz * C.E * (1 - 0.12 * ts);
    b.vy *= ts > 0 ? 1 + 0.15 * ts : 1 + 0.25 * ts;
    b.vx += 0.3 * (b.ss || 0);
    b.ts = ts * 0.6; b.ss = (b.ss || 0) * 0.6;
  }

  /** Moves the ball by dt seconds (exact flight under gravity and spin) and reports table bounces, net hits and floor hits in ev. */
  function adv(b, dt, ev) {
    let left = dt;
    for (let guard = 0; left > 1e-9 && guard < 6; guard++) {
      let t = left, hit = '';
      const g = gEff(b), a = axOf(b), xAt = tt => b.x + b.vx * tt + a * tt * tt / 2;
      if (b.z < 1e-6 && b.z > -1e-6 && b.vz < 0 && Math.abs(b.x) <= C.HW && Math.abs(b.y) <= C.HL) { t = 0; hit = 'table'; }   // landed exactly at the end of the last step
      else if (b.z >= -1e-6) {
        const tz = timeToZ(b, 0);
        if (tz !== null && tz <= t) { const x = xAt(tz), y = b.y + b.vy * tz; if (Math.abs(x) <= C.HW && Math.abs(y) <= C.HL) { t = tz; hit = 'table'; } }
      }
      if (b.vy !== 0 && b.y * b.vy <= 0) {   // moving towards the net (or exactly on its line)
        const tn = -b.y / b.vy;
        if (tn >= 0 && tn <= t) {
          const zn = b.z + b.vz * tn - g * tn * tn / 2, xn = xAt(tn);
          if (zn < C.NET && zn > -0.03 && Math.abs(xn) <= C.HW + C.POST) { t = tn; hit = zn > C.NET - 0.02 ? 'clip' : 'net'; }   // the top 2 cm: it clips the tape and rolls over
        }
      }
      if (!hit && b.z > C.FLOOR) { const tf = timeToZ(b, C.FLOOR); if (tf !== null && tf <= t) { t = tf; hit = 'floor'; } }
      move(b, t); left -= t;
      if (hit === 'table') { bounce(b); ev.push({ k: 'bounce', side: b.y < 0 ? 0 : 1 }); }
      else if (hit === 'clip') { const fw = b.vy > 0 ? 1 : -1; b.y = fw * 0.002; b.vy *= 0.7; b.vx *= 0.8; b.vz = Math.max(Math.abs(b.vz) * 0.35, 0.3); b.ts = (b.ts || 0) * 0.5; ev.push({ k: 'clip' }); }
      else if (hit === 'net') { const back = b.vy > 0 ? -1 : 1; b.y = back * 0.012; b.vy = back * Math.abs(b.vy) * 0.12; b.vx *= 0.3; b.vz = Math.min(b.vz, 0) * 0.3; b.ts = 0; b.ss = 0; ev.push({ k: 'net' }); }
      else if (hit === 'floor') { b.z = C.FLOOR; b.vz = Math.abs(b.vz) * 0.45; b.vx *= 0.6; b.vy *= 0.6; b.ts = 0; b.ss = 0; if (b.vz < 0.35) b.vz = 0; ev.push({ k: 'floor' }); }
      if (b.z < C.FLOOR) { b.z = C.FLOOR; if (b.vz < 0) b.vz = 0; b.vx *= 0.98; b.vy *= 0.98; b.ts = 0; b.ss = 0; }
    }
  }

  // ---------------------------------------------------------------- shots
  function solve(b, tx, ty, T, g, a) { return { vx: (tx - b.x - a * T * T / 2) / T, vy: (ty - b.y) / T, vz: (g * T * T / 2 - b.z) / T }; }
  function netZ(b, v, g) { if (!v.vy) return 9; const tn = -b.y / v.vy; return tn <= 0 ? 9 : b.z + v.vz * tn - g * tn * tn / 2; }
  /** A ball from where b is that lands on (tx, ty) at about `speed` m/s with spin ts/ss, lifted until it clears the net. */
  function aimShot(b, tx, ty, speed, ts, ss) {
    ts = clamp(ts || 0, -1, 1); ss = clamp(ss || 0, -1, 1);
    const g = gOf(ts), a = KS * ss, d = Math.hypot(tx - b.x, ty - b.y);
    let T = clamp(d / speed, 0.3, 1.4), v = solve(b, tx, ty, T, g, a);
    for (let i = 0; i < 40 && netZ(b, v, g) < C.NET + 0.035; i++) { T += 0.03; v = solve(b, tx, ty, T, g, a); }
    return ball(b.x, b.y, b.z, v.vx, v.vy, v.vz, ts, ss);
  }
  /** Is the ball on the backhand side of this paddle? (Everyone plays right-handed: the backhand is on your left.) */
  function onBackhand(b, pad, team) { return (b.x - pad.x) * dirOf(team) < 0; }
  /**
   * How a player's paddle meets ball b (the swipe at the moment of the hit):
   *  - swipe towards the net: a drive with topspin, harder = faster, deeper and more topspin (a smash on a high ball);
   *  - pull the paddle back towards you: a chop with backspin;
   *  - hold still: a block;
   *  - swipe sideways: aims that way and adds sidespin.
   * Where the ball touches the paddle also aims it (a ball on the paddle's edge can fly wide).
   * comp says how well the shot deals with the spin already on the ball: lift a chop with topspin, block or chop a topspin ball.
   */
  function shotParams(b, pad, team) {
    const dir = dirOf(team), off = clamp((b.x - pad.x) / C.REACH, -1.2, 1.2), bh = onBackhand(b, pad, team), fwd = pad.vy * dir;
    let p = 0, chop = 0, ts = 0.1;
    // a drive: forward, or a sweep across the body (left to right, right to left) that also goes forward
    const side = Math.abs(pad.vx || 0), drive = fwd > 0.4 || (fwd > 0.15 && side > 1.2);
    if (drive) { p = clamp((fwd + 0.4 * side - 0.4) / 2.4, 0, 1); ts = 0.15 + 0.75 * p; }
    else if (fwd < -0.4) { chop = clamp((-fwd - 0.4) / 2.4, 0, 1); ts = -(0.35 + 0.65 * chop); }
    if (bh) { p *= 0.9; ts *= ts > 0 ? 0.85 : 1.15; }   // a backhand drive is a little softer, a backhand chop cuts more
    let tx = clamp(off * 0.45 + clamp(pad.vx * 0.13, -0.4, 0.4), -0.64, 0.64);   // a sideways swing aims wide, not off the table
    const edge = Math.abs(off) - 0.82; if (edge > 0) tx += Math.sign(off) * edge * 1.8;
    const comp = (b.ts || 0) < 0 ? clamp(Math.max(p * 1.6, chop * 0.85), 0, 1) : clamp(1 - p * 0.45 + chop, 0, 1);
    return { tx: tx, p: p, chop: chop, ts: clamp(ts, -1, 1), ss: clamp(pad.vx / 2.5, -1, 1) * 0.9, comp: comp, bh: bh };
  }
  /**
   * The return when `team`'s paddle meets ball b. aim = { tx, p, chop, ts, ss, comp, bh } (robots) skips the paddle.
   * Spin left on the incoming ball that the shot does not deal with (1 - comp) throws it off: topspin pops it up and long,
   * backspin drops it into the net. Incoming sidespin pushes it sideways.
   */
  function returnShot(b, pad, team, aim) {
    const dir = dirOf(team), a = aim || shotParams(b, pad, team), comp = clamp(a.comp == null ? 1 : a.comp, 0, 1);
    const p = clamp(a.p || 0, 0, 1), chop = clamp(a.chop || 0, 0, 1);
    let ty, sp, ts = a.ts == null ? 0.15 + 0.75 * p : a.ts, sm = 0;
    if (chop > 0) { ty = 0.6 + 0.35 * chop; sp = 2.7; }
    else { ty = 0.55 + 0.42 * p; sp = 3.1 + 3.6 * p; if (p > 0.75 && b.z > 0.22) { sp += 0.8; ts = Math.min(ts, 0.5); sm = 1; ty = 1.02; } }   // smash: fast and steep, aimed a little short of the end
    const left = (1 - comp) * (sm ? 0.15 : 1);   // a smash hits down through the ball: the spin on it hardly matters
    const tin = (b.ts || 0) * left, tx = a.tx + 0.25 * (b.ss || 0) * left;
    const out = aimShot(b, tx, dir * ty, sp, ts, a.ss);
    out.vz += 1.1 * tin; out.bh = a.bh ? 1 : 0; out.sm = sm;
    return out;
  }
  /** Doubles: each half of a side, split by the centre line, as seen by its own team. My right half is +x for team 0. */
  const rightSign = team => dirOf(team);
  /** Is x in `team`'s right half? (The centre line belongs to both halves; the ball is 2 cm across.) */
  const inRightHalf = (x, team) => x * rightSign(team) >= -0.02;
  /**
   * A serve from behind the server's end: it bounces on the server's half first, then on the other half.
   * aimX -1..1 (world x), power 0..1, ts/ss spin (-1..1). The flight is worked out backwards through the first bounce, spin and all.
   * dbl (doubles): the serve goes diagonally, from the server's right half to the receiver's right half.
   */
  function serveShot(pad, team, aimX, power, ts, ss, dbl) {
    const dir = dirOf(team), p = clamp(power || 0, 0, 1);
    ts = clamp(ts || 0, -1, 1); ss = clamp(ss || 0, -1, 1);
    let sx = clamp(pad.x, -0.85, 0.85); const sy = -dir * clamp(Math.abs(pad.y), C.HL + 0.05, 1.6);
    let P2x = clamp(aimX || 0, -1, 1) * 0.55; const P2y = dir * (0.7 + 0.45 * p), P1y = -dir * (dbl ? 1.0 : 0.8);
    const rs = rightSign(team), rr = rightSign(1 - team);   // the server's right is +rs, the receiver's right is +rr (= -rs)
    if (dbl) { sx = rs * clamp(sx * rs, 0.2, 0.85); P2x = rr * clamp(0.38 - (aimX || 0) * rs * 0.25, 0.12, 0.62); }
    const g1 = gOf(ts), g2 = gOf(ts * 0.6), fy = ts > 0 ? 1 + 0.15 * ts : 1 + 0.25 * ts, ez = C.E * (1 - 0.12 * ts);
    let T2 = 0.6 - 0.12 * p, vy = 0, vz2 = 0, T1 = 0, vzPre = 0, z0 = 0;
    for (let i = 0; i < 40; i++, T2 += 0.03) {
      vy = (P2y - P1y) / T2; vz2 = g2 * T2 / 2;
      vzPre = -vz2 / ez; T1 = (P1y - sy) / (vy / fy);
      z0 = -vzPre * T1 - g1 * T1 * T1 / 2;
      const tn = -P1y / vy; if (vz2 * tn - g2 * tn * tn / 2 >= C.NET + 0.04 && z0 >= 0.08) break;
    }
    const a1 = KS * ss, a2 = KS * ss * 0.6;
    const vxFor = tx => (tx - sx - a1 * T1 * T1 / 2 - (a1 * T1 + 0.3 * ss) * T2 - a2 * T2 * T2 / 2) / (T1 + T2);
    const p1 = vx => sx + vx * T1 + a1 * T1 * T1 / 2;
    let vx0 = vxFor(P2x);
    const over = Math.abs(p1(vx0)) - 0.66;
    if (over > 0) vx0 = vxFor(clamp(P2x - Math.sign(p1(vx0)) * over * (T1 + T2) / T1, -0.7, 0.7));   // keep the first bounce on the table
    if (dbl) {   // both bounces must stay in their right halves: move the target and then the server towards the sides
      for (let i = 0; i < 30; i++) {
        const x1 = p1(vx0), x2 = P2x;
        if (x1 * rs >= 0.08 && x1 * rs <= 0.68 && x2 * rr >= 0.08) break;
        if (x1 * rs < 0.08) { if (P2x * rr > 0.14) P2x -= rr * 0.04; else sx = rs * Math.min(0.85, sx * rs + 0.05); }
        else if (x1 * rs > 0.68) P2x += rr * 0.04;
        vx0 = vxFor(P2x);
      }
    }
    return ball(sx, sy, z0, vx0, vy / fy, vzPre + g1 * T1, ts, ss);
  }
  /**
   * A serve from a swipe (vx sideways, fwd towards the net, both m/s; a tap is 0, 0): a forward swipe serves longer with
   * topspin, pulling back serves short with backspin, a sideways swipe aims that way and adds sidespin.
   */
  function serveFromSwipe(vx, fwd) {
    const aim = clamp(vx / 1.6, -1, 1), ss = clamp(vx / 2.5, -1, 1) * 0.8;
    if (fwd < -0.3) return { aim: aim, pow: 0.1, ts: -(0.3 + 0.6 * clamp((-fwd - 0.3) / 2, 0, 1)), ss: ss };
    const pow = clamp((fwd - 0.3) / 2.5, 0, 1);
    return { aim: aim, pow: pow, ts: fwd > 0.3 ? 0.2 + 0.6 * pow : 0, ss: ss };
  }
  /** A short name for the shot that made ball b, for the screen ('' for a plain one). */
  function shotName(b) {
    const ts = b.ts || 0, ss = b.ss || 0;
    let n = '';
    if (b.sm) n = 'Smash';
    else if (ts < -0.3) n = 'Chop';
    else if (ts > 0.5) n = 'Topspin';
    else if (Math.abs(ss) > 0.45) n = 'Sidespin';
    return n && b.bh ? 'Backhand ' + n.toLowerCase() : n;
  }
  function canHit(b, pad) { return Math.abs(b.x - pad.x) <= C.REACH && b.z >= -0.12 && b.z <= C.TOP; }
  /**
   * The paddle as it meets ball b, or null if it does not reach it. lx: where the paddle was a step ago. A fast sideways
   * swing moves the paddle several cm a frame, so the paddle is taken at the point of its sweep nearest the ball.
   */
  function contactPad(b, pad, lx) {
    const a = lx == null ? pad.x : lx, x = clamp(b.x, Math.min(a, pad.x), Math.max(a, pad.x));
    const q = { x: x, y: pad.y, vx: pad.vx || 0, vy: pad.vy || 0 };
    return canHit(b, q) ? q : null;
  }
  /** Did the ball just pass the paddle's plane on its way to `team`'s end? */
  // prevPadY: where the paddle was a step ago. A fast push moves the paddle several cm a frame, so the test is swept: the ball
  // was in front of the old paddle and is now level with or behind the new one (else a hard swing jumps over the ball).
  function crossed(prevY, b, padY, team, prevPadY) {
    const d = dirOf(team), pp = prevPadY == null ? padY : prevPadY;
    return b.vy * d < 0 && (prevY - pp) * d > 0 && (b.y - padY) * d <= 0;
  }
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
      b: ball(0, -1.5, 0.2), bc: [0, 0], serve: false, sb: 0, tried: false, pads: pads, pend: null, pendPt: null, wt: -1, why: '', lastHitAt: 0, ev: [], bot: [], toss: null, clip: false, qtried: false };
    newPoint(R, 0, 1);
    return R;
  }
  /** Ready for the next point: who serves and who receives (from the score keeper). */
  function newPoint(R, srv, rcv) {
    R.rid++; R.ph = 'serve'; R.phAt = R.t; R.srv = srv; R.rcv = rcv;
    R.ord = R.n === 4 ? [srv, rcv, (srv + 2) % 4, (rcv + 2) % 4] : [srv, rcv];
    R.oi = 0; R.next = srv; R.hTeam = teamOf(srv); R.hitter = srv; R.hits = 0; R.bc = [0, 0]; R.serve = false; R.sb = 0; R.tried = false;
    R.pend = null; R.pendPt = null; R.wt = -1; R.why = ''; R.toss = null; R.clip = false; R.qtried = false;
    holdBall(R);
  }
  // ---- the toss: the ball rises from the open palm (more than 16 cm) and is served as it comes down ----
  const PALM_Z = 0.12;
  function tossUp(zHit) { return Math.sqrt(2 * C.G * Math.max(0.22, zHit - PALM_Z + 0.08)); }
  /** Seconds from the toss until the falling ball reaches the serve's contact height zHit. */
  function tossTime(zHit) { const v = tossUp(zHit), d = v * v - 2 * C.G * (zHit - PALM_Z); return (v + Math.sqrt(Math.max(0, d))) / C.G; }
  function tossZ(zHit, t) { const v = tossUp(zHit); return PALM_Z + v * t - C.G * t * t / 2; }
  /** Where the ball is while the server holds or tosses it (x, y: the palm, or the planned serve's start). */
  function heldBall(pad, team, toss, t) {
    const d = dirOf(team);
    if (toss) { const b = toss.b, zh = b ? b.z : 0.25; return ball(b ? b.x : clamp(pad.x, -0.85, 0.85), b ? b.y : pad.y + d * 0.07, Math.max(PALM_Z, tossZ(zh, t))); }
    return ball(clamp(pad.x, -0.85, 0.85), pad.y + d * 0.07, PALM_Z + 0.02 * Math.sin(t * 5));
  }
  function holdBall(R) { R.b = heldBall(R.pads[R.srv], teamOf(R.srv), R.toss, R.toss ? R.t - R.toss.at : R.t); }
  /** The server tosses; ball b (planned with serveShot) is served when the toss comes down to it. */
  function beginToss(R, b) {
    if (R.ph !== 'serve' || (R.toss && R.toss.b)) return false;
    R.toss = { at: R.t, b: copyBall(b) }; R.ev.push({ k: 'toss', seat: R.srv });
    return true;
  }
  /** A guest's toss (its serve follows in a moment): show it on the host's table. */
  function remoteToss(R, seat, m) {
    if (R.ph !== 'serve' || R.srv !== seat || m.rid !== R.rid || R.toss) return false;
    R.toss = { at: R.t, b: null }; return true;
  }
  function startServe(R, b) {
    if (R.ph !== 'serve') return false;
    R.b = copyBall(b); R.ph = 'rally'; R.phAt = R.t; R.serve = true; R.sb = 0; R.hTeam = teamOf(R.srv); R.hitter = R.srv;
    R.hits = 1; R.oi = 1; R.next = R.ord[1]; R.bc = [0, 0]; R.tried = false; R.lastHitAt = R.t; R.pend = null; R.pendPt = null;
    R.toss = null; R.clip = false; R.qtried = false; R.whiff = false;
    R.ev.push({ k: 'hit', seat: R.srv, serve: true });
    return true;
  }
  function doHit(R, seat, b) {
    R.b = b; R.hits++; R.hTeam = teamOf(seat); R.hitter = seat; R.bc = [0, 0]; R.serve = false;
    R.oi = (R.oi + 1) % R.ord.length; R.next = R.ord[R.oi]; R.tried = false; R.qtried = false; R.lastHitAt = R.t; R.pend = null; R.pendPt = null; R.whiff = false;
    R.ev.push({ k: 'hit', seat: seat });
  }
  /** The rally is over. A "missed" point waits while a guest's hit may still be on its way. */
  function award(R, team, why, deferrable) {
    if (R.ph !== 'rally') return;
    if (deferrable && R.pend && team === R.hTeam) { if (!R.pendPt) R.pendPt = { team: team, why: why }; return; }
    R.ph = 'point'; R.wt = team; R.why = why; R.phAt = R.t; R.pend = null; R.pendPt = null;
    R.ev.push({ k: 'point', team: team, why: why });
  }
  /** A serve that touched the net and still landed right: no point, the same player serves again. */
  function letServe(R) {
    if (R.ph !== 'rally') return;
    R.ph = 'point'; R.wt = -1; R.why = 'Let: the serve touched the net. Serve again'; R.phAt = R.t; R.pend = null; R.pendPt = null;
    R.ev.push({ k: 'point', team: -1, why: R.why, let: true });
  }
  /** Did the ball touch this paddle's face (smaller than the reach for a shot)? */
  function touches(b, pad) { return Math.abs(b.x - pad.x) <= 0.11 && b.z >= -0.06 && b.z <= 0.6; }
  function tryHit(R, s, io) {
    const p = R.pads[s], q = contactPad(R.b, p, p.lx);
    if (!q) return false;
    doHit(R, s, returnShot(R.b, q, teamOf(s), io.ctl(s) === 'bot' ? botAim(R, s, io) : null));
    return true;
  }
  /** One physics step of a rally with all the rules. */
  function stepRally(R, dt, io) {
    const prevY = R.b.y, ev = [];
    adv(R.b, dt, ev);
    for (let i = 0; i < ev.length && R.ph === 'rally'; i++) {
      const e = ev[i], h = R.hTeam, r = 1 - h; R.ev.push(e);
      if (e.k === 'bounce') {
        if (R.serve && R.sb === 0) {
          if (e.side !== h) award(R, r, 'Fault: a serve must bounce on your own side first');
          else if (R.n === 4 && !inRightHalf(R.b.x, h)) award(R, r, 'Fault: in doubles the serve starts from your right half');
          else R.sb = 1;
        }
        else if (e.side === h) award(R, r, R.serve ? 'Fault: the serve bounced twice on the server’s side' : 'The ball bounced on the hitter’s own side');
        else if (R.serve && R.bc[r] === 0 && R.n === 4 && !inRightHalf(R.b.x, r)) award(R, r, 'Fault: in doubles the serve must land in the receiver’s right half (diagonally)');
        else if (R.serve && R.bc[r] === 0 && R.clip) letServe(R);
        else if (++R.bc[r] >= 2) award(R, h, 'The ball bounced twice');
      } else if (e.k === 'clip') { if (R.serve) R.clip = true;
      } else if (e.k === 'floor') {
        if (R.bc[r] >= 1) award(R, h, 'Missed the ball', true); else award(R, r, R.serve ? 'Fault: the serve went out' : 'Out!');
      }
    }
    if (R.ph === 'rally' && (Math.abs(R.b.y) > 4.5 || Math.abs(R.b.x) > 3.5)) { const r = 1 - R.hTeam; if (R.bc[r] >= 1) award(R, R.hTeam, 'Missed the ball', true); else award(R, r, 'Out!'); }
    if (R.ph !== 'rally') return;
    const s = R.next, p = R.pads[s], team = teamOf(s);
    const mine = () => {
      if (R.ph !== 'rally' || R.tried || !crossed(prevY, R.b, p.y, team, p.ly)) return;
      // a ball that goes past the paddle out of reach (too high, or wide) is not lost yet: move back behind it and hit it
      // as it comes down. The point is lost only when it reaches the floor.
      if (R.bc[team] < 1) { R.tried = true; return; }
      if (io.ctl(s) === 'remote') { if (!R.pend) R.pend = { seat: s, at: R.t }; return; }
      if (!tryHit(R, s, io) && !R.whiff) { R.whiff = true; R.ev.push({ k: 'miss', seat: s }); }
    };
    // doubles: partners take turns, so the partner must keep out of the way. The ball meets whoever stands nearer the net first.
    const q = R.n === 4 ? (s + 2) % 4 : -1, qp = q >= 0 ? R.pads[q] : null;
    const partner = () => {
      if (!qp || R.ph !== 'rally' || R.qtried || R.hTeam === team || R.pend || !crossed(prevY, R.b, qp.y, team, qp.ly)) return;
      R.qtried = true;
      if (R.bc[team] >= 1 && touches(R.b, qp)) { R.ev.push({ k: 'touch', seat: q }); award(R, 1 - team, 'Out of turn: it was the partner’s shot (partners take turns)'); }
    };
    if (qp && Math.abs(qp.y) < Math.abs(p.y)) { partner(); mine(); } else { mine(); partner(); }
    for (let k = 0; k < R.pads.length; k++) { R.pads[k].ly = R.pads[k].y; R.pads[k].lx = R.pads[k].x; }
  }
  /**
   * The host's clock tick. io = { ctl(seat) -> 'local' | 'remote' | 'bot', rnd() -> 0..1 }.
   * 'local' paddles are moved by the host's own player, 'remote' ones by guests (they send their hits), 'bot' ones here.
   */
  function tick(R, dt, io) {
    R.t += dt;
    for (let s = 0; s < R.n; s++) if (io.ctl(s) === 'bot') botMove(R, s, dt, io);
    if (R.ph === 'serve') {
      const c = io.ctl(R.srv), wait = R.t - R.phAt;
      if (R.toss && R.toss.b && R.t - R.toss.at >= tossTime(R.toss.b.z)) { startServe(R, R.toss.b); return; }
      if (R.toss && !R.toss.b && R.t - R.toss.at > 2.5) R.toss = null;   // a guest's serve never came
      if ((c === 'bot' && wait > 0.5) || (c === 'local' && wait > 9) || (c === 'remote' && wait > 12)) { if (R.toss && !R.toss.b) R.toss = null; beginToss(R, botServe(R, io)); }
      holdBall(R);
    } else if (R.ph === 'rally') {
      stepRally(R, dt, io);
      if (R.ph === 'rally' && R.pend) {
        const late = R.t - R.pend.at;
        if ((R.pendPt && late > C.LAT) || late > 3) { const pp = R.pendPt || { team: R.hTeam, why: 'Missed the ball' }; R.pend = null; R.pendPt = null; award(R, pp.team, pp.why); }
      }
    }
    for (let k = 0; k < R.pads.length; k++) { R.pads[k].ly = R.pads[k].y; R.pads[k].lx = R.pads[k].x; }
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
  /**
   * Robot levels. sp paddle speed; r0 + r1·rnd reaction time; err / big how badly it reads the ball and how often it
   * misreads it a lot; tx how close to the side lines it aims; p0 + p1·rnd its normal power; smash / chop how often it
   * smashes a high ball / chops a low one; top its topspin; ss its sidespin; comp how well it handles your spin.
   */
  const LEVELS = {
    1: { sp: 1.6, r0: 0.18, r1: 0.2, err: 0.4, big: 0.28, tx: 0.45, p0: 0.05, p1: 0.35, smash: 0.2, chop: 0, top: 0.3, ss: 0.1, comp: 0.3 },
    2: { sp: 2.1, r0: 0.1, r1: 0.16, err: 0.3, big: 0.16, tx: 0.6, p0: 0.15, p1: 0.55, smash: 0.5, chop: 0.15, top: 0.6, ss: 0.35, comp: 0.6 },
    3: { sp: 2.6, r0: 0.06, r1: 0.1, err: 0.24, big: 0.1, tx: 0.66, p0: 0.3, p1: 0.55, smash: 0.8, chop: 0.22, top: 0.85, ss: 0.6, comp: 0.9 }
  };
  /** io.level (1 easy, 2 medium, 3 hard) for every robot, or io.levelOf(seat) for each one. */
  function levelOf(io, s) { return LEVELS[io.levelOf ? io.levelOf(s) : io.level] || LEVELS[2]; }
  function botMove(R, s, dt, io) {
    const p = R.pads[s], team = teamOf(s), home = homePad(R.n, s), L = levelOf(io, s);
    const bt = R.bot[s] || (R.bot[s] = { key: '', err: 0, react: 0.15, pred: null });
    let tx = home.x;
    if (R.ph === 'rally' && R.next === s && R.hTeam !== team) {
      const key = R.rid + ':' + R.hits;
      if (bt.key !== key) {   // a robot reads the ball a little late and sometimes badly: that is how it loses points
        bt.key = key; bt.react = L.r0 + io.rnd() * L.r1; bt.err = (io.rnd() - 0.5) * L.err;
        if (io.rnd() < L.big) bt.err += (io.rnd() < 0.5 ? -1 : 1) * (0.2 + io.rnd() * 0.15);
        bt.pred = predictCross(R.b, p.y, team);
      }
      tx = R.t - R.lastHitAt > bt.react && bt.pred ? bt.pred.x + bt.err : p.x;
    } else if (R.ph === 'rally' && R.n === 4 && R.next === s) tx = R.b.x * 0.6;   // my turn next: get behind the ball
    else if (R.ph === 'rally' && R.n === 4 && R.hTeam !== team && teamOf(R.next) === team) {   // my partner's shot: step out of the ball's way
      const key = 'q' + R.rid + ':' + R.hits;
      if (bt.key !== key) { bt.key = key; bt.pred = predictCross(R.b, p.y, team); }
      if (bt.pred) { const side = Math.sign(home.x - bt.pred.x) || Math.sign(home.x) || 1; tx = clamp(bt.pred.x + side * 0.5, -C.XMAX, C.XMAX); }
    }
    const sp = L.sp, mx = clamp(tx - p.x, -sp * dt, sp * dt), my = clamp(home.y - p.y, -1.2 * dt, 1.2 * dt);
    p.x += mx; p.y += my; p.vx = mx / dt; p.vy = my / dt;
  }
  function botAim(R, s, io) {
    const L = levelOf(io, s), b = R.b, team = teamOf(s), bh = onBackhand(b, R.pads[s], team);
    const tx = (io.rnd() * 2 - 1) * L.tx, comp = clamp(L.comp + (io.rnd() - 0.5) * 0.3, 0, 1);
    if (b.z < 0.3 && io.rnd() < L.chop) {
      const chop = 0.4 + io.rnd() * 0.6;
      return { tx: tx, p: 0, chop: chop, ts: -(0.35 + 0.65 * chop), ss: (io.rnd() * 2 - 1) * L.ss * 0.5, comp: comp, bh: bh };
    }
    const p = b.z > 0.3 && io.rnd() < L.smash ? 0.82 + io.rnd() * 0.18 : L.p0 + io.rnd() * L.p1;
    return { tx: tx, p: p, chop: 0, ts: 0.1 + p * L.top, ss: (io.rnd() * 2 - 1) * L.ss, comp: comp, bh: bh };
  }
  function botServe(R, io) {
    const L = levelOf(io, R.srv);
    return serveShot(R.pads[R.srv], teamOf(R.srv), io.rnd() * 2 - 1, io.rnd() * 0.6, (io.rnd() * 2 - 1) * L.top * 0.8, (io.rnd() * 2 - 1) * L.ss, R.n === 4);
  }

  // ---------------------------------------------------------------- guests
  /** What the host sends to the guests (about 30 times a second). */
  function snap(R) {
    const b = R.b;
    return { ph: R.ph, rid: R.rid, hits: R.hits, nx: R.next, srv: R.srv, hm: R.hTeam, bc: R.bc.slice(), sv: R.serve ? 1 : 0, sb: R.sb,
      b: ballArr(b), p: R.pads.map(p => [r4(p.x), r4(p.y)]), wt: R.wt, why: R.why };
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
    if (L.ph === 'serve') {   // my serve: I hold and toss the ball here; someone else's: the host's updates show their toss
      L.tt = (L.tt || 0) + dt; L.ply = null; L.plx = null;
      if (!(me && me.seat === L.srv && me.pad)) return out;
      const team = teamOf(L.srv);
      if (L.toss) {
        L.toss.t += dt;
        if (L.toss.t >= tossTime(L.toss.b.z)) {
          const b = L.toss.b; L.toss = null;
          L.ph = 'rally'; L.b = copyBall(b); L.sv = 1; L.sb = 0; L.hm = team; L.hits = 1; L.bc = [0, 0]; L.nx = -1; L.tried = false;
          out.push({ k: 'served', seat: me.seat, mine: true, b: ballArr(b) });
          return out;
        }
        L.b = heldBall(me.pad, team, L.toss, L.toss.t);
      } else L.b = heldBall(me.pad, team, null, L.tt);
      return out;
    }
    if (L.ph !== 'rally' && L.ph !== 'point') return out;
    const ev = [];
    for (let left = dt; left > 1e-9;) {
      const h = Math.min(C.STEP, left), py = L.b.y; left -= h; ev.length = 0;
      adv(L.b, h, ev);
      const ply = L.ply, plx = L.plx; L.ply = me && me.pad ? me.pad.y : null; L.plx = me && me.pad ? me.pad.x : null;
      for (let i = 0; i < ev.length; i++) {
        const e = ev[i]; out.push(e);
        if (e.k === 'bounce' && L.ph === 'rally') { if (L.sv && L.sb === 0 && e.side === L.hm) L.sb = 1; else if (e.side !== L.hm) L.bc[e.side]++; }
      }
      if (L.ph === 'rally' && me && me.active && L.nx === me.seat && !L.tried) {
        const team = teamOf(me.seat);
        if (crossed(py, L.b, me.pad.y, team, ply)) {
          const q = L.bc[team] >= 1 ? contactPad(L.b, me.pad, plx) : null;
          if (q) {
            L.b = returnShot(L.b, q, team); L.hits++; L.hm = team; L.bc = [0, 0]; L.sv = 0; L.nx = -1; L.tried = false; L.whiff = false;
            out.push({ k: 'hit', seat: me.seat, mine: true, prev: L.hits - 1, b: ballArr(L.b) });
          } else if (L.bc[team] < 1) L.tried = true;
          else if (!L.whiff) { L.whiff = true; out.push({ k: 'whiff', seat: me.seat, mine: true }); }   // not lost yet: get behind it again
        }
      }
    }
    return out;
  }
  /** My toss as a guest: the serve (sent to the host as a 'served' event from localStep) follows when the ball comes down. */
  function localToss(L, me, aimX, power, ts, ss) {
    if (L.ph !== 'serve' || L.srv !== me.seat || L.toss) return false;
    L.toss = { t: 0, b: serveShot(me.pad, teamOf(me.seat), aimX, power, ts, ss, (L.pads || []).length === 4) };
    return true;
  }
  /** My serve as a guest at once (no toss): returns the ball to send to the host (or null if it is not my serve). */
  function localServe(L, me, aimX, power, ts, ss) {
    if (L.ph !== 'serve' || L.srv !== me.seat) return null;
    const team = teamOf(me.seat), b = serveShot(me.pad, team, aimX, power, ts, ss, (L.pads || []).length === 4);
    L.ph = 'rally'; L.b = b; L.sv = 1; L.sb = 0; L.hm = team; L.hits = 1; L.bc = [0, 0]; L.nx = -1; L.tried = false;
    return ballArr(b);
  }
  /**
   * A new update from the host, `age` seconds old. Returns the guest's new copy (moved forward to "now") and the events
   * that happened on the way, or null to keep the current copy (I hit the ball and the host has not seen it yet).
   */
  function reconcile(L, S, age, me) {
    if (L && L.rid === S.rid && L.ph === 'rally' && S.hits < L.hits && !L.stale) return null;
    const X = fromSnap(S);
    if (L && L.rid === S.rid && L.hits === S.hits && L.tried) X.tried = true;
    if (L && L.rid === S.rid && L.ph === 'serve' && S.ph === 'serve') { X.toss = L.toss; X.tt = L.tt; }   // my toss goes on
    const out = localStep(X, clamp(age, 0, 0.4), me);
    return { L: X, out: out };
  }

  const api = { C: C, teamOf: teamOf, dirOf: dirOf, ball: ball, copyBall: copyBall, adv: adv, aimShot: aimShot, returnShot: returnShot, serveShot: serveShot,
    shotParams: shotParams, inRightHalf: inRightHalf, beginToss: beginToss, remoteToss: remoteToss, localToss: localToss, tossTime: tossTime, serveFromSwipe: serveFromSwipe, shotName: shotName, onBackhand: onBackhand, gOf: gOf, ballArr: ballArr, LEVELS: LEVELS,
    canHit: canHit, contactPad: contactPad, crossed: crossed, clampView: clampView, homePad: homePad, newRally: newRally, newPoint: newPoint, holdBall: holdBall,
    startServe: startServe, tick: tick, stepRally: stepRally, remoteHit: remoteHit, remoteServe: remoteServe, predictCross: predictCross,
    botServe: botServe, botAim: botAim, snap: snap, fromSnap: fromSnap, localStep: localStep, localServe: localServe, reconcile: reconcile };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.TTPhys = api;
})(typeof window !== 'undefined' ? window : this);
