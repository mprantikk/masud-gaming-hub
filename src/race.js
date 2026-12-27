/**
 * Car race: a pseudo-3D road racer played against robot drivers on this device (no network).
 *
 * Your car is a silver Toyota Axio Hybrid with an automatic gearbox: it starts in EV mode (quiet, on the battery) and the engine
 * joins in at speed. The hybrid battery charges when you brake or coast and from ⚡ pick-ups on the road; it powers e-Boost.
 *
 * The first part (RaceCore) is pure: tracks, physics, robots, laps. It has no screen and runs in node for the tests.
 * The second part (open / stop) draws the road on a canvas, plays the sound and reads the keys and touch buttons.
 *
 * World units: the road is 2 * ROAD_W wide, a segment is SEG long. A car's x is in road half-widths (-1..1 is on the road).
 */
(function (root) {
  'use strict';
  // ======================================================= RaceCore =======================================================
  const SEG = 200, ROAD_W = 2000, RUMBLE = 3, LANES = 3;
  const STEP = 1 / 60, MAX = SEG / STEP;                  // top speed (without boost): one segment per frame
  const ACCEL = MAX / 5.5, BRAKE = -MAX, DECEL = -MAX / 6, OFF_DECEL = -MAX / 2, OFF_LIMIT = MAX / 4;
  const CENTRIFUGAL = 0.3, CAR_W = 520, CAR_LEN = 330, KMH = 190, BOOST = 1.28;
  const CAR_WX = CAR_W / ROAD_W;                          // a car's width in road half-widths
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const mod = (v, n) => ((v % n) + n) % n;
  const easeIn = (a, b, p) => a + (b - a) * Math.pow(p, 2);
  const easeInOut = (a, b, p) => a + (b - a) * ((-Math.cos(p * Math.PI) / 2) + 0.5);
  const overlap = (x1, w1, x2, w2) => !((x1 + w1 / 2) < (x2 - w2 / 2) || (x1 - w1 / 2) > (x2 + w2 / 2));
  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  /** The tracks. Each piece of road: [enter, hold, leave, curve, hill] in segments; curve <0 left, >0 right; hill in road heights. */
  const TRACKS = {
    city: {
      name: 'Dhaka Expressway', icon: '🏙️', sub: 'Day · fast curves · city', theme: 'day', seed: 7,
      road: [[25, 25, 25, 0, 0], [50, 50, 50, 2, 20], [25, 50, 25, 0, -20], [50, 50, 50, -3, 0], [25, 25, 25, 0, 40], [40, 80, 40, 4, 0], [25, 25, 25, 0, -40],
        [50, 30, 50, -2, 20], [30, 60, 30, 0, 0], [40, 40, 40, 5, -20], [25, 25, 25, -5, 0], [50, 100, 50, 0, 30], [40, 40, 40, -3, -30], [50, 50, 50, 2, 0], [30, 60, 30, 0, 0]],
      scenery: ['building', 'building', 'lamp', 'billboard', 'tree']
    },
    night: {
      name: 'Hatirjheel Night', icon: '🌉', sub: 'Night · lights on the lake · S-bends', theme: 'night', seed: 21,
      road: [[25, 50, 25, 0, 0], [40, 40, 40, -4, 0], [40, 40, 40, 4, 0], [30, 60, 30, 0, 30], [50, 50, 50, -2, -30], [25, 25, 25, 5, 0], [25, 25, 25, -5, 0],
        [40, 80, 40, 0, 0], [50, 50, 50, 3, 20], [50, 50, 50, -3, -20], [30, 60, 30, 0, 0], [40, 40, 40, 6, 0], [40, 60, 40, -2, 0], [30, 40, 30, 0, 0]],
      scenery: ['lamp', 'lamp', 'building', 'billboard', 'tree']
    },
    beach: {
      name: 'Marine Drive Sunset', icon: '🌅', sub: "Sunset · Cox's Bazar · big hills", theme: 'sunset', seed: 33,
      road: [[25, 25, 25, 0, 0], [50, 50, 50, 0, 60], [50, 50, 50, 0, -60], [40, 60, 40, 3, 30], [40, 60, 40, -3, -30], [25, 25, 25, 0, 80], [25, 25, 25, 0, -80],
        [50, 80, 50, 2, 0], [30, 30, 30, -5, 40], [30, 30, 30, 5, -40], [50, 100, 50, 0, 0], [40, 40, 40, -2, 50], [40, 40, 40, 2, -50], [30, 60, 30, 0, 0]],
      scenery: ['palm', 'palm', 'palm', 'sign', 'billboard']
    }
  };
  const SPRITES = {   // world width, world height, solid (you crash into it)
    tree: [1300, 1700, 1], palm: [1100, 2300, 1], building: [3000, 5000, 1], lamp: [450, 2600, 1], billboard: [2600, 2100, 1], sign: [700, 900, 1], orb: [330, 330, 0]
  };
  const BOARDS = ['MP GAMING HUB', 'LUDO STAR 🎲', 'MONOPOLY DHAKA', 'DRIVE SAFE', 'CHA BREAK ☕', 'TABLE TENNIS 🏓', 'HYBRID = SMART'];

  function buildTrack(id) {
    const def = TRACKS[id] || TRACKS.city, r = rng(def.seed), segs = [];
    const lastY = () => (segs.length ? segs[segs.length - 1].p2.world.y : 0);
    const add = (curve, y) => {
      const n = segs.length;
      segs.push({ index: n, curve: curve, sprites: [], p1: { world: { y: lastY(), z: n * SEG }, camera: {}, screen: {} }, p2: { world: { y: y, z: (n + 1) * SEG }, camera: {}, screen: {} }, dark: Math.floor(n / RUMBLE) % 2 });
    };
    def.road.forEach(([e, h, l, c, hill]) => {
      const y0 = lastY(), y1 = y0 + hill * SEG, total = e + h + l;
      for (let n = 0; n < e; n++) add(easeIn(0, c, n / e), easeInOut(y0, y1, n / total));
      for (let n = 0; n < h; n++) add(c, easeInOut(y0, y1, (e + n) / total));
      for (let n = 0; n < l; n++) add(easeInOut(c, 0, n / l), easeInOut(y0, y1, (e + h + n) / total));
    });
    // the road ends where it began: level it out
    const back = lastY(); for (let n = 0; n < 60; n++) add(0, easeInOut(back, 0, (n + 1) / 60));
    const L = segs.length * SEG;
    // scenery on both sides
    for (let n = 12; n < segs.length; n += 4 + Math.floor(r() * 4)) {
      const kind = def.scenery[Math.floor(r() * def.scenery.length)], side = r() < 0.5 ? -1 : 1;
      const sp = { type: kind, offset: side * (kind === 'building' ? 1.9 + r() * 1.6 : 1.25 + r() * 0.9), v: r(), text: BOARDS[Math.floor(r() * BOARDS.length)] };
      segs[n].sprites.push(sp);
      if (kind === 'lamp' && n + 2 < segs.length) segs[n + 2].sprites.push({ type: 'lamp', offset: -sp.offset, v: r() });
    }
    // chevron signs on the outside of sharp curves
    for (let n = 0; n < segs.length; n += 6) { const c = segs[n].curve; if (Math.abs(c) >= 3) segs[n].sprites.push({ type: 'sign', offset: c > 0 ? -1.2 : 1.2, dir: c > 0 ? 1 : -1, v: 0 }); }
    // ⚡ battery pick-ups on the road
    for (let n = 150; n < segs.length - 40; n += 110 + Math.floor(r() * 90)) segs[n].sprites.push({ type: 'orb', offset: (r() - 0.5) * 1.4, v: 0, taken: -1 });
    return { id: id in TRACKS ? id : 'city', def: def, segs: segs, L: L };
  }
  const segAt = (tr, z) => tr.segs[Math.floor(mod(z, tr.L) / SEG) % tr.segs.length];

  const AI = [
    { name: 'Robo Max 🤖', color: '#e63946', kind: 'sedan' }, { name: 'Nila', color: '#2f6fdf', kind: 'hatch' }, { name: 'Tuntun', color: '#f4c430', kind: 'sedan' },
    { name: 'Rafi', color: '#2bb673', kind: 'coupe' }, { name: 'Bijli ⚡', color: '#3a3f4b', kind: 'coupe' }
  ];
  const DIFF = { easy: [0.74, 0.84, 1], normal: [0.84, 0.94, 1], hard: [0.93, 1.02, 0] };   // skill range, rubber band on/off

  function newRace(trackId, opts) {
    opts = opts || {};
    const tr = buildTrack(trackId), laps = clamp(opts.laps | 0 || 3, 1, 9), diff = DIFF[opts.diff] ? opts.diff : 'normal', r = rng((opts.seed || 1) * 977 + 13);
    const [lo, hi] = DIFF[diff];
    const me = slot => ({ id: 'me', me: true, ai: false, name: opts.name || 'You', color: '#c9ced6', kind: 'axio', dist: -slot * 700, x: slot % 2 ? 0.45 : -0.45, speed: 0, lap: 0, laps: [], lapStart: 0, fin: 0, batt: 0.6, mode: 'EV', gear: 1, steer: 0, rpm: 1100 });
    const robot = (a, slot, k, id) => ({ id: id, ai: true, name: a.name, color: a.color, kind: a.kind, dist: -slot * 700, x: slot % 2 ? 0.45 : -0.45, line: (r() - 0.5) * 1.1, speed: 0, lap: 0, laps: [], lapStart: 0, fin: 0, skill: lo + (hi - lo) * (k === 0 ? 1 : r()), steer: 0 });
    let cars;
    if (Array.isArray(opts.grid) && opts.grid.length) {
      // a race with friends: grid = [{ id, slot, name, color, kind, me, ai }]: the same on every device, only "me" differs.
      // The host runs the robots; on the other devices they are driven by the host's reports, like the other players.
      cars = [];
      opts.grid.forEach((g, k) => {
        if (g.me) cars.unshift(Object.assign(me(g.slot), { id: g.id, name: g.name || 'You' }));
        else if (g.ai) cars.push(Object.assign(robot({ name: g.name, color: g.color, kind: g.kind }, g.slot, k, g.id), { ai: !opts.guest, net: !!opts.guest }));
        else cars.push({ id: g.id, net: true, human: true, name: g.name, color: g.color, kind: g.kind || 'sedan', dist: -g.slot * 700, x: g.slot % 2 ? 0.45 : -0.45, speed: 0, lap: 0, laps: [], lapStart: 0, fin: 0, steer: 0 });
      });
    } else {
      cars = [me(5)];
      AI.forEach((a, i) => cars.push(robot(a, i, i, 'r' + i)));
    }
    if (Array.isArray(opts.grid)) cars.forEach(c => { const g = opts.grid.find(x => x.id === c.id); if (g) { c.seat = g.seat; c.key = g.key; } });
    cars.forEach(c => { c.nd = c.dist; c.nx = c.x; });
    const traffic = [];
    for (let i = 0; i < 9; i++) traffic.push({ kind: i % 3 === 0 ? 'bus' : 'cng', color: i % 3 === 0 ? '#d7263d' : '#1f9d55', dist: tr.L * (0.12 + i / 9 * 0.85), x: [-0.66, 0, 0.66][Math.floor(r() * 3)], speed: MAX * (0.26 + r() * 0.14), traffic: true });
    return { track: tr, laps: laps, diff: diff, cars: cars, traffic: traffic, t: 0, phase: opts.wait ? 'grid' : 'countdown', count: 3.2, raceT: 0, ev: [], doneT: 0, shake: 0, mp: !!opts.grid };
  }

  const kmhOf = v => (v / MAX) * KMH;
  const GEARS = [0, 25, 50, 80, 112, 145];
  const gearOf = kmh => { let g = 1; for (let i = 1; i < GEARS.length; i++) if (kmh >= GEARS[i]) g = i + 1; return g; };
  /** Engine speed for the auto gearbox: climbs through each gear and drops at each shift. */
  function rpmOf(kmh) { const g = gearOf(kmh), lo = GEARS[g - 1], hi = g < GEARS.length ? GEARS[g] : 210; return 1100 + 5200 * clamp((kmh - lo) / (hi - lo), 0, 1); }
  const zDiff = (a, b, L) => mod(a - b + L / 2, L) - L / 2;     // how far b is behind a on the loop (negative: ahead)

  function lapDone(st, c) {
    const lap = Math.floor(c.dist / st.track.L);
    if (lap > c.lap && c.dist >= 0) {
      const t = st.raceT - c.lapStart; c.laps.push(t); c.lapStart = st.raceT; c.lap = lap;
      if (c.me) st.ev.push({ t: 'lap', lap: lap, time: t });
      if (lap >= st.laps && !c.fin) { c.fin = st.raceT; if (c.me) st.ev.push({ t: 'finish', time: c.fin }); }
    }
  }

  /** One physics step. input: { left, right, gas, brake, boost }. */
  function step(st, dt, input) {
    st.t += dt; input = input || {};
    const tr = st.track, L = tr.L, P = st.cars[0];
    if (st.shake > 0) st.shake = Math.max(0, st.shake - dt * 2.5);
    if (st.phase === 'grid') return;   // waiting for everyone to join
    if (st.phase === 'countdown') {
      const before = Math.ceil(st.count); st.count -= dt;
      if (Math.ceil(st.count) !== before && st.count > 0) st.ev.push({ t: 'count', n: Math.ceil(st.count) });
      if (st.count <= 0) { st.phase = 'race'; st.ev.push({ t: 'go' }); }
      return;
    }
    if (st.phase === 'race' || st.phase === 'done') st.raceT += dt;
    // ---- your car ----
    const seg = segAt(tr, P.dist), pct = P.speed / MAX, playing = !P.fin;
    // pedals are 0..1 (a key or a button is 1; a pedal pressed lower gives more)
    const gasAmt = playing ? clamp(+input.gas || 0, 0, 1) : 1, brakeAmt = playing ? clamp(+input.brake || 0, 0, 1) : 0;
    const gas = gasAmt > 0.05, brake = brakeAmt > 0.05;
    const boosting = playing && !!input.boost && P.batt > 0.02 && P.speed > MAX * 0.1;
    P.horn = playing && !!input.horn;
    // steering is analog (-1..1): tilt and the wheel give it directly, keys and buttons ramp it up and back, so it is smooth
    let want = input.steer != null ? clamp(+input.steer || 0, -1, 1) : (input.right ? 1 : 0) - (input.left ? 1 : 0);
    if (!playing) want = clamp(-P.x * 2, -1, 1);   // after the finish it drives itself
    const rate = input.steer != null ? 14 : Math.abs(want) < Math.abs(P.steer) || want * P.steer < 0 ? 6 : 3.4;
    P.steer += clamp(want - P.steer, -rate * dt, rate * dt);
    const dx = dt * 2.1 * (0.3 + 0.7 * Math.min(1, pct)) * Math.min(1, pct * 5);
    P.x += P.steer * dx;
    P.x -= dt * 2 * pct * pct * seg.curve * CENTRIFUGAL;
    const top = boosting ? MAX * BOOST : MAX;
    if (gas || !playing || boosting) { const k = boosting ? 1.8 : gasAmt; if (P.speed < top * (boosting ? 1 : 0.35 + 0.65 * gasAmt)) P.speed = Math.min(top, P.speed + ACCEL * k * dt * (P.speed > MAX * 0.7 && !boosting ? 0.7 : 1)); else if (!boosting) P.speed += DECEL * 0.5 * dt; }
    else if (!brake) P.speed += DECEL * dt;
    if (brake) P.speed += BRAKE * brakeAmt * dt;
    if (P.speed > top) P.speed -= (P.speed - top) * Math.min(1, dt * 1.6);
    P.off = Math.abs(P.x) > 1;
    if (P.off) {
      if (P.speed > OFF_LIMIT) P.speed += OFF_DECEL * dt;
      for (const sp of seg.sprites) {
        const S = SPRITES[sp.type]; if (!S[2]) continue;
        const w = S[0] / ROAD_W; if (overlap(P.x, CAR_WX, sp.offset + Math.sign(sp.offset) * w / 2, w)) {
          P.speed = MAX / 6; P.dist = seg.p1.world.z - CAR_LEN + Math.floor(P.dist / L) * L; P.x *= 0.9; st.shake = 1; st.ev.push({ t: 'crash' }); break;
        }
      }
    }
    for (const sp of seg.sprites) if (sp.type === 'orb' && sp.taken !== P.lap && Math.abs(P.x - sp.offset) < CAR_WX * 0.9) { sp.taken = P.lap; P.batt = Math.min(1, P.batt + 0.3); st.ev.push({ t: 'orb' }); }
    // bumping into other cars
    for (const c of st.cars.concat(st.traffic)) {
      if (c === P) continue;
      const d = zDiff(c.dist, P.dist, L);
      if (d > 0 && d < CAR_LEN && Math.abs(c.x - P.x) < CAR_WX * 0.85 && P.speed > c.speed) {
        P.speed = c.speed * 0.9; P.dist -= CAR_LEN - d; st.shake = Math.max(st.shake, 0.55); st.ev.push({ t: 'bump' });
        c.x += (c.x >= P.x ? 1 : -1) * 0.12;
      }
    }
    P.x = clamp(P.x, -2.6, 2.6); P.speed = clamp(P.speed, 0, MAX * BOOST);
    // the hybrid battery
    const kmh = kmhOf(P.speed);
    if (boosting) P.batt -= 0.24 * dt;
    else if (brake && P.speed > 0) P.batt += 0.14 * dt;
    else if (!gas && P.speed > MAX * 0.1) P.batt += 0.05 * dt;
    const ev = !boosting && kmh < 55 && P.batt > 0.12;
    if (ev && gas) P.batt -= 0.025 * dt;
    P.batt = clamp(P.batt, 0, 1); P.boost = boosting;
    const mode = boosting ? 'BOOST' : ev ? 'EV' : 'HYBRID';
    if (mode !== P.mode) { if (mode === 'HYBRID' && P.mode === 'EV') st.ev.push({ t: 'engine' }); P.mode = mode; }
    const g = gearOf(kmh); if (g !== P.gear) { st.ev.push({ t: 'shift', up: g > P.gear, gear: g }); P.gear = g; }
    P.rpm = rpmOf(kmh); P.braking = brake;
    P.dist += P.speed * dt; lapDone(st, P);
    // ---- robots ----
    const drivers = st.cars.filter(c => !c.ai), horns = drivers.filter(c => c.horn);
    const PZ = drivers.reduce((a, c) => a + c.dist, 0) / drivers.length;
    for (let i = 1; i < st.cars.length; i++) {
      const c = st.cars[i];
      if (c.net) {   // driven on another device: carry on at its speed and ease toward where it last said it was
        c.nd += c.speed * dt;
        if (Math.abs(c.nd - c.dist) > 3000) c.dist = c.nd; else c.dist += c.speed * dt + (c.nd - c.dist) * Math.min(1, dt * 5);
        c.x += (c.nx - c.x) * Math.min(1, dt * 9);
        continue;
      }
      if (!c.ai) continue;
      let ahead = 0; for (let k = 2; k < 40; k += 4) ahead = Math.max(ahead, Math.abs(segAt(tr, c.dist + k * SEG).curve));
      let target = MAX * c.skill * (1 - Math.min(0.16, ahead * 0.028));
      if (DIFF[st.diff][2]) { const gap = c.dist - PZ; if (gap < -3000) target *= 1.08; else if (gap > 5000) target *= 0.93; }
      if (c.fin) target = MAX * 0.5;
      c.speed += clamp(target - c.speed, -MAX * dt, ACCEL * 0.85 * dt);
      // steer around whoever is slower just ahead
      let dodge = 0;
      // the horn: a robot just ahead of you moves over to let you by
      for (const h of horns) { const hd = zDiff(c.dist, h.dist, L); if (hd > 0 && hd < 4500 && Math.abs(c.x - h.x) < CAR_WX * 1.8) { dodge = c.x >= h.x ? 1 : -1; break; } }
      if (!dodge) for (const o of st.cars.concat(st.traffic)) {
        if (o === c) continue;
        const d = zDiff(o.dist, c.dist, L);
        if (d > 0 && d < 2600 && Math.abs(o.x - c.x) < CAR_WX * 1.3 && o.speed < c.speed) {
          dodge = o.x > 0.45 ? -1 : o.x < -0.45 ? 1 : c.x >= o.x ? 1 : -1;
          if (d < CAR_LEN && Math.abs(o.x - c.x) < CAR_WX * 0.8) c.speed = Math.min(c.speed, o.speed * 0.98);
          break;
        }
      }
      if (dodge) { c.x += dodge * dt * 1.1; c.steer = dodge; } else { c.x += clamp(c.line - c.x, -1, 1) * dt * 0.5; c.steer *= 0.9; }
      c.x = clamp(c.x, -0.85, 0.85);
      c.dist += c.speed * dt; lapDone(st, c);
    }
    for (const c of st.traffic) {
      c.dist = mod(c.dist + c.speed * dt, L);
      for (const h of horns) {   // buses and CNGs move over for the horn too, a little slower
        const hd = zDiff(c.dist, h.dist, L);
        if (hd > 0 && hd < 4500 && Math.abs(c.x - h.x) < CAR_WX * 1.8) { c.x = clamp(c.x + (c.x >= h.x ? 1 : -1) * dt * 0.8, -0.85, 0.85); break; }
      }
    }
    // the end of the race
    if (P.fin && st.phase === 'race') { st.phase = 'done'; st.doneT = st.raceT; }
    if (!st.mp && st.phase === 'done' && (st.cars.every(c => c.fin) || st.raceT - st.doneT > 7)) { st.phase = 'over'; st.ev.push({ t: 'over' }); }
  }

  /** The running order: finished cars by time, then everyone else by distance. */
  function standings(st) {
    if (st.order) { const by = {}; st.cars.forEach(c => { by[c.id] = c; }); const out = st.order.map(id => by[id]).filter(Boolean); st.cars.forEach(c => { if (out.indexOf(c) === -1) out.push(c); }); return out; }
    return st.cars.slice().sort((a, b) => (a.fin && b.fin ? a.fin - b.fin : a.fin ? -1 : b.fin ? 1 : b.dist - a.dist));
  }
  /** A finishing time for a car still on the road when the race ends (from its average speed so far). */
  function etaOf(st, c) { if (c.fin) return c.fin; const left = st.laps * st.track.L - c.dist, v = Math.max(c.speed, MAX * 0.4); return st.raceT + left / v; }

  const Core = { SEG, ROAD_W, MAX, KMH, CAR_W, CAR_WX, TRACKS, SPRITES, buildTrack, newRace, step, standings, etaOf, segAt, kmhOf, gearOf, rpmOf, mod, rng };
  if (typeof module !== 'undefined' && module.exports) { module.exports = Core; return; }
  root.RaceCore = Core;

  // ======================================================= the screen =======================================================
  const doc = root.document;
  const reduced = () => !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const store = { get: k => { try { return root.localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { root.localStorage.setItem(k, v); } catch (e) { /* private mode */ } } };
  const fmt = t => { if (!(t >= 0)) return '--:--.--'; const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(2); };
  const ord = n => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
  const THEMES = {
    day: { sky: ['#6fb6ff', '#cfe9ff', '#fff3df'], grass: ['#86c96f', '#79bd63'], road: ['#8d939c', '#878d96'], rumble: ['#ffffff', '#e2464b'], lane: '#ffffff', fog: '#dcecff', far: '#9db6d6', near: '#7f9cc4', sun: '#fff7c2', night: 0 },
    night: { sky: ['#070b24', '#1d1a4d', '#4a2d6e'], grass: ['#14244e', '#112046'], road: ['#3a3f52', '#363b4d'], rumble: ['#f5f7ff', '#ff4d6d'], lane: '#ffd35c', fog: '#1a1d45', far: '#1c2150', near: '#272c66', sun: '#f3f0ff', night: 1 },
    sunset: { sky: ['#ff8a5c', '#ffb38a', '#ffe3b0'], grass: ['#e7c98f', '#dfbf82'], road: ['#8a7f86', '#84797f'], rumble: ['#ffffff', '#ff7043'], lane: '#fff4dc', fog: '#ffd2a8', far: '#c77d8f', near: '#a8667f', sun: '#fff1c9', night: 0 }
  };
  const SKY_CARS = ['#e63946', '#2f6fdf', '#f4c430', '#2bb673', '#3a3f4b'];

  // ---------------- sound: an engine, the EV whine, wind and tyres, made with oscillators ----------------
  function makeAudio() {
    const AC = root.AudioContext || root.webkitAudioContext; if (!AC) return null;
    let ac; try { ac = new AC(); } catch (e) { return null; }
    // iPhone / iPad: play even when the silent switch is on, and start the sound on the first tap that lets it
    try { if (root.navigator && navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* older Safari */ }
    let warmed = false;
    const unlock = () => {
      try {
        if (ac.state !== 'running' && ac.state !== 'closed') ac.resume();
        if (!warmed) { const b = ac.createBuffer(1, 1, 22050), src = ac.createBufferSource(); src.buffer = b; src.connect(ac.destination); src.start(0); warmed = true; }
      } catch (e) { /* not yet */ }
    };
    const onVisible = () => { if (!doc.hidden) unlock(); };
    const UNLOCK_ON = ['touchend', 'pointerup', 'click', 'keydown'];
    UNLOCK_ON.forEach(t => doc.addEventListener(t, unlock, true)); doc.addEventListener('visibilitychange', onVisible);
    const master = ac.createGain(); master.gain.value = 0.9; master.connect(ac.destination);
    const eng = ac.createOscillator(), eng2 = ac.createOscillator(), lp = ac.createBiquadFilter(), eg = ac.createGain();
    eng.type = 'sawtooth'; eng2.type = 'square'; lp.type = 'lowpass'; lp.frequency.value = 700; eg.gain.value = 0;
    eng.connect(lp); eng2.connect(lp); lp.connect(eg); eg.connect(master); eng.start(); eng2.start();
    const ev = ac.createOscillator(), evg = ac.createGain(); ev.type = 'sine'; evg.gain.value = 0; ev.connect(evg); evg.connect(master); ev.start();
    const len = ac.sampleRate * 1.5, buf = ac.createBuffer(1, len, ac.sampleRate), dd = buf.getChannelData(0); for (let i = 0; i < len; i++) dd[i] = Math.random() * 2 - 1;
    const noise = ac.createBufferSource(), bp = ac.createBiquadFilter(), ng = ac.createGain(); noise.buffer = buf; noise.loop = true; bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.7; ng.gain.value = 0;
    noise.connect(bp); bp.connect(ng); ng.connect(master); noise.start();
    const set = (p, v) => p.setTargetAtTime(v, ac.currentTime, 0.05);
    // the horn: two notes together, like a real car horn
    const h1 = ac.createOscillator(), h2 = ac.createOscillator(), hlp = ac.createBiquadFilter(), hg = ac.createGain();
    h1.type = 'square'; h2.type = 'square'; h1.frequency.value = 415; h2.frequency.value = 523; hlp.type = 'lowpass'; hlp.frequency.value = 1900; hg.gain.value = 0;
    h1.connect(hlp); h2.connect(hlp); hlp.connect(hg); hg.connect(master); h1.start(); h2.start();
    let muted = store.get('race_mute') === '1';
    const A = {
      get muted() { return muted; },
      mute(m) { muted = m; store.set('race_mute', m ? '1' : '0'); set(master.gain, m ? 0 : 0.9); },
      resume() { unlock(); },
      horn(on) { hg.gain.setTargetAtTime(on && !muted ? 0.11 : 0, ac.currentTime, 0.015); },
      update(P, on) {
        if (!on || muted) { set(eg.gain, 0); set(evg.gain, 0); set(ng.gain, 0); return; }
        const kmh = kmhOf(P.speed) || 0, engine = P.mode !== 'EV', rpm = P.rpm || 1100;
        set(eng.frequency, 28 + rpm / 42); set(eng2.frequency, 14 + rpm / 84); set(lp.frequency, 400 + rpm / 5);
        set(eg.gain, engine ? 0.045 + 0.03 * (rpm / 6300) : 0);
        set(ev.frequency, 260 + kmh * 7); set(evg.gain, kmh > 1 ? (engine ? 0.006 : 0.022) : 0);
        set(bp.frequency, P.off ? 300 : P.boost ? 1800 : 700 + kmh * 4);
        set(ng.gain, P.off ? 0.09 : P.boost ? 0.06 : Math.min(0.03, kmh / 190 * 0.03));
      },
      beep(f, d, type) { if (muted) return; const o = ac.createOscillator(), g = ac.createGain(); o.type = type || 'square'; o.frequency.value = f; g.gain.setValueAtTime(0.08, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + d); o.connect(g); g.connect(master); o.start(); o.stop(ac.currentTime + d); },
      thump() { if (muted) return; const o = ac.createOscillator(), g = ac.createGain(); o.frequency.setValueAtTime(140, ac.currentTime); o.frequency.exponentialRampToValueAtTime(40, ac.currentTime + 0.25); g.gain.setValueAtTime(0.25, ac.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.3); o.connect(g); g.connect(master); o.start(); o.stop(ac.currentTime + 0.32); },
      zap() { if (muted) return; [660, 990, 1320].forEach((f, i) => setTimeout(() => A.beep(f, 0.12, 'triangle'), i * 60)); },
      close() { UNLOCK_ON.forEach(t => doc.removeEventListener(t, unlock, true)); doc.removeEventListener('visibilitychange', onVisible); try { ac.close(); } catch (e) { /* closed */ } }
    };
    return A;
  }

  // ---------------- drawing helpers ----------------
  function poly(ctx, pts, color) { ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]); ctx.closePath(); ctx.fill(); }
  function rrect(ctx, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function shade(hex, k) {   // lighten (k>0) or darken (k<0) a #rrggbb colour
    const n = parseInt(hex.slice(1), 16), f = c => Math.round(k > 0 ? c + (255 - c) * k : c * (1 + k));
    return 'rgb(' + f(n >> 16) + ',' + f((n >> 8) & 255) + ',' + f(n & 255) + ')';
  }

  /** A car from behind. (x, y) is the middle of its bottom edge, w its width in pixels. */
  function drawCar(ctx, x, y, w, c, night, lean) {
    const h = w * (c.kind === 'bus' ? 1.05 : c.kind === 'cng' ? 0.95 : c.kind === 'coupe' ? 0.52 : 0.6), l = w / 2, sk = (lean || 0) * w * 0.035;
    if (w < 2) return;
    ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.beginPath(); ctx.ellipse(x, y - h * 0.02, l * 1.06, h * 0.09, 0, 0, Math.PI * 2); ctx.fill();
    if (c.kind === 'bus') {
      ctx.fillStyle = '#1b1b1f'; rrect(ctx, x - l * 0.92, y - h * 0.16, w * 0.2, h * 0.16, w * 0.03); ctx.fill(); rrect(ctx, x + l * 0.52, y - h * 0.16, w * 0.2, h * 0.16, w * 0.03); ctx.fill();
      const g = ctx.createLinearGradient(x - l, 0, x + l, 0); g.addColorStop(0, shade(c.color, -0.25)); g.addColorStop(0.5, c.color); g.addColorStop(1, shade(c.color, -0.3));
      ctx.fillStyle = g; rrect(ctx, x - l, y - h, w, h * 0.9, w * 0.06); ctx.fill();
      ctx.fillStyle = '#20324a'; rrect(ctx, x - l * 0.86, y - h * 0.92, w * 0.86, h * 0.3, w * 0.03); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(x - l * 0.86, y - h * 0.92, w * 0.86, h * 0.06);
      ctx.fillStyle = '#ffe27a'; if (w > 40) { ctx.font = '800 ' + Math.round(w * 0.075) + 'px system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.fillText('DHAKA ↔ CTG', x, y - h * 0.48); }
      ctx.fillStyle = '#ff3b3b'; ctx.fillRect(x - l * 0.95, y - h * 0.3, w * 0.09, h * 0.08); ctx.fillRect(x + l * 0.77, y - h * 0.3, w * 0.09, h * 0.08);
      return;
    }
    if (c.kind === 'cng') {   // a green auto-rickshaw (three wheels: two at the back)
      ctx.fillStyle = '#16161a'; rrect(ctx, x - l * 0.86, y - h * 0.2, w * 0.18, h * 0.2, w * 0.04); ctx.fill(); rrect(ctx, x + l * 0.5, y - h * 0.2, w * 0.18, h * 0.2, w * 0.04); ctx.fill();
      const g = ctx.createLinearGradient(x - l, 0, x + l, 0); g.addColorStop(0, '#147a40'); g.addColorStop(0.5, '#22b35e'); g.addColorStop(1, '#127038');
      ctx.fillStyle = g; rrect(ctx, x - l * 0.9, y - h * 0.98, w * 0.9, h * 0.82, w * 0.22); ctx.fill();
      ctx.fillStyle = '#0d0f14'; rrect(ctx, x - l * 0.62, y - h * 0.82, w * 0.62, h * 0.4, w * 0.08); ctx.fill();
      ctx.strokeStyle = '#9aa3ad'; ctx.lineWidth = Math.max(1, w * 0.015);
      for (let k = 1; k < 5; k++) { const xx = x - l * 0.62 + w * 0.62 * k / 5; ctx.beginPath(); ctx.moveTo(xx, y - h * 0.82); ctx.lineTo(xx, y - h * 0.42); ctx.stroke(); }
      ctx.fillStyle = '#ffd23f'; ctx.fillRect(x - l * 0.5, y - h * 0.32, w * 0.5, h * 0.08);
      ctx.fillStyle = '#ff3b3b'; ctx.fillRect(x - l * 0.85, y - h * 0.4, w * 0.1, h * 0.08); ctx.fillRect(x + l * 0.65, y - h * 0.4, w * 0.1, h * 0.08);
      return;
    }
    const axio = c.kind === 'axio', body = c.color;
    // tyres
    ctx.fillStyle = '#121418'; rrect(ctx, x - l * 0.98, y - h * 0.24, w * 0.2, h * 0.24, w * 0.04); ctx.fill(); rrect(ctx, x + l * 0.58, y - h * 0.24, w * 0.2, h * 0.24, w * 0.04); ctx.fill();
    // lower body
    const g = ctx.createLinearGradient(0, y - h * 0.58, 0, y - h * 0.08);
    if (axio) { g.addColorStop(0, '#f4f6f9'); g.addColorStop(0.35, '#c4cad3'); g.addColorStop(0.7, '#9aa1ac'); g.addColorStop(1, '#6f7682'); }
    else { g.addColorStop(0, shade(body, 0.35)); g.addColorStop(0.45, body); g.addColorStop(1, shade(body, -0.45)); }
    ctx.fillStyle = g; rrect(ctx, x - l, y - h * 0.6, w, h * 0.5, w * 0.09); ctx.fill();
    // cabin
    const top = c.kind === 'hatch' ? 0.98 : 1, tw = c.kind === 'coupe' ? 0.58 : 0.66;
    const cg = ctx.createLinearGradient(0, y - h * top, 0, y - h * 0.55);
    if (axio) { cg.addColorStop(0, '#dfe3e9'); cg.addColorStop(1, '#a9b0ba'); } else { cg.addColorStop(0, shade(body, 0.2)); cg.addColorStop(1, shade(body, -0.25)); }
    poly(ctx, [x - l * tw + sk, y - h * top, x + l * tw + sk, y - h * top, x + l * 0.9, y - h * 0.56, x - l * 0.9, y - h * 0.56], cg);
    const wg = ctx.createLinearGradient(0, y - h * 0.95, 0, y - h * 0.6); wg.addColorStop(0, night ? '#0b0f1c' : '#28344a'); wg.addColorStop(1, night ? '#151b2e' : '#4b5b77');
    poly(ctx, [x - l * (tw - 0.08) + sk, y - h * (top - 0.06), x + l * (tw - 0.08) + sk, y - h * (top - 0.06), x + l * 0.78, y - h * 0.62, x - l * 0.78, y - h * 0.62], wg);
    if (!night) { ctx.fillStyle = 'rgba(255,255,255,.22)'; poly(ctx, [x - l * 0.3 + sk, y - h * (top - 0.06), x - l * 0.1 + sk, y - h * (top - 0.06), x - l * 0.38, y - h * 0.62, x - l * 0.6, y - h * 0.62]); ctx.fill(); }
    // trunk lip and a shine line
    ctx.fillStyle = 'rgba(255,255,255,.45)'; ctx.fillRect(x - l * 0.86, y - h * 0.575, w * 0.86, Math.max(1, h * 0.018));
    // tail lights (they glow when braking)
    const lit = c.braking, lw = w * 0.27, lh = h * 0.11, ly = y - h * 0.5;
    ctx.save(); if (lit || night) { ctx.shadowColor = '#ff2a2a'; ctx.shadowBlur = w * (lit ? 0.18 : 0.08); }
    ctx.fillStyle = lit ? '#ff3030' : '#c4161c'; rrect(ctx, x - l * 0.97, ly, lw, lh, lh * 0.35); ctx.fill(); rrect(ctx, x + l * 0.97 - lw, ly, lw, lh, lh * 0.35); ctx.fill(); ctx.restore();
    ctx.fillStyle = lit ? '#ffd0c8' : '#ff8a7a'; ctx.fillRect(x - l * 0.9, ly + lh * 0.3, lw * 0.45, lh * 0.3); ctx.fillRect(x + l * 0.9 - lw * 0.45, ly + lh * 0.3, lw * 0.45, lh * 0.3);
    // a chrome strip between the lights, the badge and the plate
    ctx.fillStyle = axio ? '#eef1f5' : 'rgba(255,255,255,.35)'; ctx.fillRect(x - l * 0.44, ly + lh * 0.35, w * 0.44, lh * 0.3);
    if (axio && w > 30) {
      // a chrome badge of our own (not a maker's logo): a polished oval with a raised wing mark
      const ex = x, ey = ly + lh * 0.5, erx = w * 0.05, ery = lh * 0.46;
      const cg = ctx.createLinearGradient(ex, ey - ery, ex, ey + ery); cg.addColorStop(0, '#ffffff'); cg.addColorStop(0.45, '#c3c9d2'); cg.addColorStop(0.55, '#8d95a1'); cg.addColorStop(1, '#eef1f5');
      ctx.fillStyle = cg; ctx.strokeStyle = '#5d6571'; ctx.lineWidth = Math.max(1, w * 0.007);
      ctx.beginPath(); ctx.ellipse(ex, ey, erx, ery, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#2f5bea'; ctx.beginPath(); ctx.ellipse(ex, ey, erx * 0.72, ery * 0.68, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#e9edf3'; ctx.beginPath();
      ctx.moveTo(ex - erx * 0.55, ey + ery * 0.1); ctx.quadraticCurveTo(ex, ey - ery * 0.75, ex + erx * 0.55, ey + ery * 0.1); ctx.quadraticCurveTo(ex, ey - ery * 0.25, ex - erx * 0.55, ey + ery * 0.1); ctx.fill();
      ctx.fillRect(ex - erx * 0.06, ey - ery * 0.3, erx * 0.12, ery * 0.6);
      if (w > 70) {
        ctx.font = '800 ' + Math.round(w * 0.045) + 'px system-ui,sans-serif'; ctx.textBaseline = 'middle';
        ctx.textAlign = 'left'; ctx.fillStyle = '#5d6570'; ctx.fillText('AXIO', x - l * 0.86, y - h * 0.3);
        ctx.textAlign = 'right'; ctx.save(); ctx.shadowColor = '#3aa0ff'; ctx.shadowBlur = w * 0.03; ctx.fillStyle = '#2f86ff'; ctx.fillText('HYBRID', x + l * 0.86, y - h * 0.3); ctx.restore();
      }
    }
    ctx.fillStyle = '#fbfbf7'; rrect(ctx, x - w * 0.14, y - h * 0.34, w * 0.28, h * 0.13, w * 0.015); ctx.fill();
    if (w > 70) { ctx.fillStyle = '#26303d'; ctx.font = '700 ' + Math.round(w * 0.032) + 'px system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(axio ? 'DHAKA METRO-LA' : 'RACE', x, y - h * 0.3); ctx.fillText(axio ? '36-0140' : String(c.name || '').slice(0, 8).toUpperCase(), x, y - h * 0.25); }
    // bumper
    ctx.fillStyle = axio ? '#7b828d' : shade(body, -0.55); rrect(ctx, x - l * 0.96, y - h * 0.16, w * 0.96, h * 0.08, h * 0.04); ctx.fill();
    if (axio && c.boost) {   // e-Boost: electric blue under the car
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; const bg = ctx.createRadialGradient(x, y - h * 0.05, 0, x, y - h * 0.05, w * 0.6);
      bg.addColorStop(0, 'rgba(80,170,255,.75)'); bg.addColorStop(1, 'rgba(80,170,255,0)'); ctx.fillStyle = bg; ctx.fillRect(x - w * 0.6, y - h * 0.65, w * 1.2, h * 0.9); ctx.restore();
    }
  }

  /** Roadside things. (x, y): the bottom of the sprite where it meets the ground, w × h in pixels. */
  function drawSprite(ctx, sp, x, y, w, h, th, t) {
    if (w < 1.5) return;
    switch (sp.type) {
      case 'tree': {
        ctx.fillStyle = '#6b4a2b'; ctx.fillRect(x + w * 0.44, y - h * 0.42, w * 0.12, h * 0.42);
        const greens = th.night ? ['#1d4a3a', '#24584a', '#163c30'] : ['#3f9d4a', '#4fb45a', '#2f8a3d'];
        [[0.5, 0.42, 0.42], [0.3, 0.6, 0.3], [0.7, 0.58, 0.3], [0.5, 0.76, 0.3]].forEach(([cx, cy, r], i) => { ctx.fillStyle = greens[i % 3]; ctx.beginPath(); ctx.arc(x + w * cx, y - h * cy, w * r, 0, Math.PI * 2); ctx.fill(); });
        break;
      }
      case 'palm': {
        ctx.strokeStyle = '#8a6239'; ctx.lineWidth = Math.max(1, w * 0.09); ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x + w * 0.5, y); ctx.quadraticCurveTo(x + w * (0.35 + sp.v * 0.3), y - h * 0.5, x + w * 0.5, y - h * 0.86); ctx.stroke();
        ctx.fillStyle = th.night ? '#1f5640' : '#2e9b52';
        for (let k = 0; k < 6; k++) { const a = -Math.PI / 2 + (k - 2.5) * 0.55 + Math.sin(t * 1.5 + sp.v * 9) * 0.05; ctx.beginPath(); ctx.ellipse(x + w * 0.5 + Math.cos(a) * w * 0.32, y - h * 0.86 + Math.sin(a) * w * 0.18 + w * 0.06, w * 0.34, w * 0.07, a, 0, Math.PI * 2); ctx.fill(); }
        break;
      }
      case 'building': {
        const hh = h * (0.6 + sp.v * 0.6), cols = ['#e7d2b8', '#c9d6e8', '#f1c7b6', '#d4e6d0', '#dcd3f0'], col = th.night ? '#1d2146' : cols[Math.floor(sp.v * 5)];
        ctx.fillStyle = col; ctx.fillRect(x, y - hh, w, hh); ctx.fillStyle = 'rgba(0,0,0,.12)'; ctx.fillRect(x + w * 0.85, y - hh, w * 0.15, hh);
        if (w > 12) {
          const nx = 4, ny = Math.max(3, Math.round(hh / (w / 4))); for (let i = 0; i < nx; i++) for (let j = 0; j < ny - 1; j++) {
            const on = th.night ? ((i * 7 + j * 13 + Math.floor(sp.v * 50)) % 3 !== 0) : false;
            ctx.fillStyle = on ? (j % 2 ? '#ffd76a' : '#ffe9a6') : th.night ? '#2a2f5c' : 'rgba(60,90,130,.45)';
            ctx.fillRect(x + w * (0.1 + i * 0.2), y - hh + hh * (0.08 + j / ny), w * 0.12, hh / ny * 0.55);
          }
        }
        break;
      }
      case 'lamp': {
        ctx.fillStyle = '#596274'; ctx.fillRect(x + w * 0.45, y - h, w * 0.1, h);
        const ax = sp.offset > 0 ? -1 : 1; ctx.fillRect(x + w * 0.5 + (ax < 0 ? -w * 0.9 : 0), y - h, w * 0.9, w * 0.08);
        const lx = x + w * 0.5 + ax * w * 0.85, lyy = y - h + w * 0.1;
        ctx.fillStyle = th.night ? '#fff3c4' : '#dfe4ea'; ctx.beginPath(); ctx.ellipse(lx, lyy, w * 0.2, w * 0.08, 0, 0, Math.PI * 2); ctx.fill();
        if (th.night) { ctx.save(); ctx.globalCompositeOperation = 'lighter'; const g = ctx.createRadialGradient(lx, lyy, 0, lx, lyy, w * 1.6); g.addColorStop(0, 'rgba(255,220,140,.55)'); g.addColorStop(1, 'rgba(255,220,140,0)'); ctx.fillStyle = g; ctx.fillRect(lx - w * 1.6, lyy - w * 1.6, w * 3.2, w * 3.2); ctx.restore(); }
        break;
      }
      case 'billboard': {
        ctx.fillStyle = '#5b6170'; ctx.fillRect(x + w * 0.2, y - h * 0.5, w * 0.06, h * 0.5); ctx.fillRect(x + w * 0.74, y - h * 0.5, w * 0.06, h * 0.5);
        const bg = th.night ? ['#ff4d9d', '#4dd2ff', '#ffd24d'][Math.floor(sp.v * 3)] : ['#2f5bea', '#ff7a45', '#8a63ff'][Math.floor(sp.v * 3)];
        ctx.save(); if (th.night) { ctx.shadowColor = bg; ctx.shadowBlur = w * 0.15; }
        ctx.fillStyle = bg; rrect(ctx, x, y - h, w, h * 0.55, w * 0.04); ctx.fill(); ctx.restore();
        if (w > 40) { ctx.fillStyle = '#fff'; ctx.font = '900 ' + Math.round(w * 0.075) + 'px system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(sp.text || '', x + w / 2, y - h * 0.72); }
        break;
      }
      case 'sign': {
        ctx.fillStyle = '#4b5160'; ctx.fillRect(x + w * 0.46, y - h * 0.5, w * 0.08, h * 0.5);
        ctx.fillStyle = '#ffd23f'; ctx.fillRect(x, y - h, w, h * 0.55); ctx.fillStyle = '#1b1b1f';
        const d = sp.dir || 1; for (let k = 0; k < 2; k++) { const cx = x + w * (0.33 + k * 0.32); poly(ctx, [cx - d * w * 0.12, y - h * 0.95, cx + d * w * 0.08, y - h * 0.725, cx - d * w * 0.12, y - h * 0.5, cx - d * w * 0.02, y - h * 0.5, cx + d * w * 0.18, y - h * 0.725, cx - d * w * 0.02, y - h * 0.95], '#1b1b1f'); }
        break;
      }
      case 'orb': {
        const bob = Math.sin(t * 4 + sp.offset * 5) * h * 0.15, cx = x + w / 2, cy = y - h * 0.9 + bob;
        ctx.save(); ctx.globalCompositeOperation = 'lighter'; const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, w * 1.1); g.addColorStop(0, 'rgba(90,200,255,.9)'); g.addColorStop(1, 'rgba(90,200,255,0)'); ctx.fillStyle = g; ctx.fillRect(cx - w * 1.1, cy - w * 1.1, w * 2.2, w * 2.2); ctx.restore();
        ctx.fillStyle = '#e9f8ff'; ctx.beginPath(); ctx.arc(cx, cy, w * 0.42, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#1f8bff'; poly(ctx, [cx + w * 0.06, cy - w * 0.32, cx - w * 0.16, cy + w * 0.04, cx - w * 0.01, cy + w * 0.04, cx - w * 0.06, cy + w * 0.32, cx + w * 0.16, cy - w * 0.04, cx + w * 0.01, cy - w * 0.04], '#1f8bff');
        break;
      }
    }
  }

  /** The far background (hills, the skyline or the sea), drawn once per theme onto its own canvas. */
  function makeBack(th, themeId, W, H) {
    const c = doc.createElement('canvas'), w = Math.max(400, Math.round(W * 2)), h = Math.max(120, Math.round(H * 0.42));
    c.width = w; c.height = h; const x = c.getContext('2d'), r = rng(themeId.length * 99);
    if (themeId === 'sunset') {   // the sea and the far hills
      x.fillStyle = th.far; x.beginPath(); x.moveTo(0, h * 0.62); for (let i = 0; i <= 20; i++) x.lineTo(w * i / 20, h * (0.45 + r() * 0.15)); x.lineTo(w, h); x.lineTo(0, h); x.fill();
      const sg = x.createLinearGradient(0, h * 0.62, 0, h); sg.addColorStop(0, '#ff9e7a'); sg.addColorStop(1, '#5aa5c8'); x.fillStyle = sg; x.fillRect(0, h * 0.62, w, h);
      x.fillStyle = 'rgba(255,240,200,.5)'; for (let i = 0; i < 40; i++) x.fillRect(r() * w, h * (0.66 + r() * 0.3), 10 + r() * 30, 2);
    } else {
      const layer = (col, lo, hi, step, wmin) => { x.fillStyle = col; let px = 0; while (px < w) { const bw = wmin + r() * wmin * 1.6, bh = h * (lo + r() * (hi - lo)); x.fillRect(px, h - bh, bw, bh); if (themeId === 'night') { x.fillStyle = '#ffd76a'; for (let k = 0; k < bh / 9; k++) if (r() < 0.35) x.fillRect(px + 3 + r() * (bw - 8), h - bh + 4 + k * 9, 3, 3); x.fillStyle = col; } px += bw + step * r(); } };
      layer(th.far, 0.25, 0.8, 6, 18); layer(th.near, 0.15, 0.5, 10, 24);
      if (themeId === 'night') { x.fillStyle = 'rgba(120,140,255,.18)'; x.fillRect(0, h * 0.92, w, h * 0.08); }
    }
    return c;
  }

  // ---------------- the race screen ----------------
  let cur = null;
  function stop() { if (!cur) return; cur.dead = true; cancelAnimationFrame(cur.raf); cur.cleanup.forEach(f => f()); if (cur.audio) cur.audio.close(); cur.root.innerHTML = ''; cur = null; }

  function open(rootEl, opts) {
    stop(); opts = opts || {};
    const S = { root: rootEl, opts: opts, dead: false, raf: 0, cleanup: [], audio: null, st: null, keys: {}, touch: {}, autoGas: store.get('race_autogas') === '1', ctrl: store.get('race_ctrl') || 'tilt', tilt: null, tiltZero: null, wheel: 0, wheelHold: false, track: store.get('race_track') || 'city', laps: +(store.get('race_laps') || 3), diff: store.get('race_diff') || 'normal', fx: [], msg: null, paused: false };
    cur = S; S.mp = opts.match || null; S.recv = (k, m) => recv(k, m);
    rootEl.innerHTML = '<div class="race-setup" id="raceSetup"></div><div class="race-stage hidden" id="raceStageBox"><canvas id="raceCanvas" aria-label="Car race: steer with the arrow keys or the buttons"></canvas>' +
      '<div class="race-bar"><button type="button" class="rb" id="racePause" aria-label="Pause">⏸</button><button type="button" class="rb" id="raceMute" aria-label="Sound"></button><button type="button" class="rb" id="raceFull" aria-label="Full screen">⛶</button></div>' +
      '<div class="race-over hidden" id="raceOver"></div>' +
      '<div class="race-touch" id="raceTouch"></div></div>';
    const q = s => rootEl.querySelector(s);
    if (S.mp) setTimeout(beginMatch, 0); else paintSetup();

    function paintSetup() {
      const box = q('#raceSetup'); box.classList.remove('hidden'); q('#raceStageBox').classList.add('hidden');
      const best = id => { try { return JSON.parse(store.get('race_best_' + id) || 'null'); } catch (e) { return null; } };
      let h = '<div class="race-hero"><canvas id="raceHeroCar" width="300" height="190"></canvas><div><h3>Your car: Toyota Axio Hybrid</h3><p>Silver · automatic gearbox · EV mode at low speed, the engine joins in on the go. Brake and coast to charge the battery, grab ⚡ on the road, then hit <b>e-Boost</b>.</p></div></div>';
      h += '<div class="field-label">Track</div><div class="race-tracks">';
      Object.keys(TRACKS).forEach(id => { const t = TRACKS[id], b = best(id); h += '<button type="button" class="race-track' + (S.track === id ? ' on' : '') + '" data-t="' + id + '"><span class="ti">' + t.icon + '</span><b>' + t.name + '</b><small>' + t.sub + '</small><small class="best">' + (b ? '🏆 best lap ' + fmt(b.lap) + (b.race ? ' · race ' + fmt(b.race) : '') : 'No record yet') + '</small></button>'; });
      h += '</div><div class="race-opts"><label>Laps <select id="raceLaps" class="field">' + [2, 3, 5].map(n => '<option value="' + n + '"' + (S.laps === n ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>';
      h += '<label>Robots <select id="raceDiff" class="field">' + [['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']].map(([v, n]) => '<option value="' + v + '"' + (S.diff === v ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>';
      h += '<label>Steering (phone) <select id="raceCtrl" class="field">' + [['tilt', '📱 Tilt the phone'], ['wheel', '🎡 Steering wheel'], ['buttons', '◀ ▶ Buttons']].map(([v, n]) => '<option value="' + v + '"' + (S.ctrl === v ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>';
      h += '<label class="ck"><input type="checkbox" id="raceAuto"' + (S.autoGas ? ' checked' : '') + '> Auto gas</label></div>';
      h += '<button type="button" class="btn btn-primary race-go" id="raceGo">🏁 Start race</button>';
      if (opts.onMulti) h += '<button type="button" class="btn btn-subtle race-friends" id="raceFriends">👥 Race with friends (send a link)</button>';
      h += '<p class="tiny race-keys">Computer: ← → steer · ↑ gas · ↓ brake · Space e-Boost · H horn · P pause.<br>Phone: tilt (or the wheel) to steer, press the pedals: the lower you press, the harder. Press the middle of the wheel for the horn 📯: cars ahead move over.</p>';
      box.innerHTML = h;
      box.querySelectorAll('.race-track').forEach(b => b.onclick = () => { S.track = b.dataset.t; store.set('race_track', S.track); box.querySelectorAll('.race-track').forEach(x => x.classList.toggle('on', x === b)); });
      const saveOpts = () => {
        S.laps = +q('#raceLaps').value; S.diff = q('#raceDiff').value; S.autoGas = q('#raceAuto').checked; S.ctrl = q('#raceCtrl').value;
        store.set('race_laps', S.laps); store.set('race_diff', S.diff); store.set('race_autogas', S.autoGas ? '1' : '0'); store.set('race_ctrl', S.ctrl);
      };
      q('#raceGo').onclick = () => { saveOpts(); if (S.ctrl === 'tilt' && isTouch()) { askTilt(); noTilt(); } begin(); };
      if (opts.onMulti) q('#raceFriends').onclick = () => { saveOpts(); opts.onMulti({ track: S.track, laps: +q('#raceLaps').value, diff: q('#raceDiff').value }); };
      const hc = q('#raceHeroCar'), hx = hc.getContext('2d'); hx.clearRect(0, 0, 300, 190);
      const sg = hx.createRadialGradient(150, 150, 10, 150, 150, 160); sg.addColorStop(0, '#ffffff'); sg.addColorStop(1, 'rgba(255,255,255,0)'); hx.fillStyle = sg; hx.fillRect(0, 0, 300, 190);
      drawCar(hx, 150, 172, 250, { kind: 'axio', color: '#c9ced6', braking: true }, false, 0);
    }

    function begin() {
      if (!S.audio) S.audio = makeAudio(); if (S.audio) S.audio.resume();
      S.st = newRace(S.track, { laps: S.laps, diff: S.diff, name: opts.name || 'You', seed: Date.now() % 100000 });
      S.th = THEMES[S.st.track.def.theme]; S.back = null; S.fx = []; S.msg = null; S.paused = false; S.lastT = 0; S.acc = 0; S.bgOff = 0; S.newBest = false;
      q('#raceSetup').classList.add('hidden'); q('#raceStageBox').classList.remove('hidden'); q('#raceOver').classList.add('hidden');
      q('#raceMute').textContent = S.audio && S.audio.muted ? '🔇' : '🔊';
      paintDeck(); S.tiltZero = null; S.wheel = 0;
      resize(); cancelAnimationFrame(S.raf); S.raf = requestAnimationFrame(frame);
      try { q('#raceStageBox').scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { /* old browser */ }
    }
    const isTouch = () => !!(root.matchMedia && root.matchMedia('(hover: none)').matches);

    // ---- a race with friends: every device drives its own car; the host runs the robots and keeps the results ----
    function beginMatch() {
      const m = S.mp; if (S.dead || !m) return;
      if (!S.audio) S.audio = makeAudio(); if (S.audio) S.audio.resume();
      S.st = newRace(m.track, { laps: m.laps, diff: m.diff, seed: m.seed, grid: m.grid, guest: !m.isHost, wait: true, name: opts.name });
      S.th = THEMES[S.st.track.def.theme]; S.back = null; S.fx = []; S.msg = null; S.paused = false; S.lastT = 0; S.acc = 0; S.bgOff = 0; S.newBest = false;
      S.mpT0 = performance.now(); S.sendAt = 0; S.overSent = false;
      q('#raceSetup').classList.add('hidden'); q('#raceStageBox').classList.remove('hidden'); q('#raceOver').classList.add('hidden');
      q('#raceMute').textContent = S.audio && S.audio.muted ? '🔇' : '🔊'; q('#racePause').classList.add('hidden');
      paintDeck(); S.tiltZero = null; S.wheel = 0;
      if (S.ctrl === 'tilt' && isTouch()) { askTilt(); noTilt(); }
      resize(); cancelAnimationFrame(S.raf); S.raf = requestAnimationFrame(frame);
    }
    const r1 = v => Math.round(v * 1000) / 1000;
    const carMsg = c => [c.id, Math.round(c.dist), r1(c.x), Math.round(c.speed), r1(c.steer || 0), c.lap, c.fin ? Math.round(c.fin * 100) / 100 : 0, (c.boost ? 1 : 0) | (c.braking ? 2 : 0) | (c.horn ? 4 : 0)];
    function takeCar(c, a) {   // a = carMsg(...) from another device
      c.nd = a[1]; c.nx = a[2]; c.speed = a[3]; c.steer = a[4]; c.lap = a[5]; if (a[6] && !c.fin) c.fin = a[6];
      c.boost = !!(a[7] & 1); c.braking = !!(a[7] & 2); c.horn = !!(a[7] & 4); c.seenAt = performance.now();
    }
    /** Messages from the network: the host gets the guests' cars, a guest gets everything from the host. */
    function recv(fromKey, m) {
      const st = S.st; if (!st || !S.mp || !m || typeof m !== 'object') return;
      if (S.mp.isHost) {
        if (m.t !== 'rc' || !Array.isArray(m.c)) return;
        const c = st.cars.find(x => x.key && x.key === fromKey); if (c && !c.me) takeCar(c, m.c);
        return;
      }
      if (m.t !== 'rs') return;
      const P = st.cars[0];
      if (st.phase === 'grid' && m.ph !== 'grid') st.phase = m.ph === 'countdown' ? 'countdown' : 'race';
      if (st.phase === 'countdown' && m.ph === 'countdown') st.count = m.cn;
      if (m.ph !== 'grid' && m.ph !== 'countdown') {
        if (st.phase === 'countdown') { st.phase = 'race'; st.ev.push({ t: 'go' }); }
        if (Math.abs(st.raceT - m.rt) > 0.5) st.raceT = m.rt;
      }
      (m.c || []).forEach(a => {
        const c = st.cars.find(x => x.id === a[0]); if (!c) return;
        if (c.me) {   // back in a race after a reload: carry on from where the host last saw my car
          if (!S.resumed && st.raceT > 4 && P.speed === 0 && P.lap === 0 && a[1] > P.dist + 1000) { P.dist = a[1]; P.x = a[2]; P.lap = a[5]; P.fin = a[6] || 0; }
          S.resumed = true; return;
        }
        takeCar(c, a);
      });
      if (m.o && !st.order) {
        st.order = m.o; st.cars.forEach(c => { const t = m.tm && m.tm[c.id]; if (t && !c.fin) c.fin = t; });
        if (st.phase !== 'over') { st.phase = 'over'; st.ev.push({ t: 'over' }); }
      }
    }
    /** Each frame: send my car (guest) or the whole race (host) about 15 times a second; the host also starts and ends it. */
    function netTick(now) {
      const st = S.st, m = S.mp; if (!m || !st) return;
      if (m.isHost) {
        const humans = st.cars.filter(c => !c.ai && !c.me);
        if (st.phase === 'grid') {
          const ready = humans.every(c => c.seenAt), waited = now - S.mpT0;
          if ((ready && waited > 1500) || waited > 15000) st.phase = 'countdown';
        }
        if ((st.phase === 'race' || st.phase === 'done') && !S.overSent) {
          const drivers = st.cars.filter(c => !c.ai), live = drivers.filter(c => c.me || c.fin || now - (c.seenAt || 0) < 15000);
          const firsts = drivers.filter(c => c.fin).map(c => c.fin), first = firsts.length ? Math.min.apply(null, firsts) : 0;
          if ((live.length && live.every(c => c.fin)) || (first && st.raceT - first > 45)) finishMatch();
        }
      }
      if (now - S.sendAt < 66) return; S.sendAt = now;
      if (m.isHost) {
        const msg = { t: 'rs', ph: st.phase, cn: Math.round(st.count * 100) / 100, rt: Math.round(st.raceT * 100) / 100, c: st.cars.map(carMsg) };
        if (st.order) { msg.o = st.order; msg.tm = {}; st.cars.forEach(c => { if (c.fin) msg.tm[c.id] = c.fin; }); }
        m.broadcast(msg);
      } else m.send({ t: 'rc', c: carMsg(st.cars[0]) });
    }
    function finishMatch() {
      const st = S.st, m = S.mp; S.overSent = true;
      const list = standings(st); st.order = list.map(c => c.id);
      st.phase = 'over'; st.ev.push({ t: 'over' });
      const seats = [], times = [];
      list.forEach(c => { if (c.seat != null) { seats.push(c.seat); times[c.seat] = c.fin || 0; } });
      if (m.onFinish) m.onFinish(seats, times);
    }

    // ---- input ----
    const KEYMAP = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brake', KeyS: 'brake', Space: 'boost', ShiftLeft: 'boost', ShiftRight: 'boost', KeyH: 'horn' };
    const onKey = down => e => {
      if (!S.st || q('#raceStageBox').classList.contains('hidden')) return;
      if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (down && e.code === 'KeyP') { togglePause(); return; }
      const k = KEYMAP[e.code]; if (!k) return; e.preventDefault(); S.keys[k] = down;
    };
    const kd = onKey(true), ku = onKey(false);
    root.addEventListener('keydown', kd); root.addEventListener('keyup', ku);
    S.cleanup.push(() => { root.removeEventListener('keydown', kd); root.removeEventListener('keyup', ku); });
    // ---- the phone deck: brake pedal · steering · boost · gas pedal ----
    const WHEEL_SVG = '<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="44" fill="none" stroke="#2b2f45" stroke-width="11"/><circle cx="50" cy="50" r="44" fill="none" stroke="#4a5070" stroke-width="3" stroke-dasharray="6 5"/><path d="M8 52 Q50 40 92 52 L80 62 Q50 54 20 62Z" fill="#3a3f5c"/><path d="M50 56 L44 93 L56 93Z" fill="#3a3f5c"/><circle class="hub" cx="50" cy="54" r="16" fill="#c9ced6" stroke="#2b2f45" stroke-width="3"/><text x="50" y="53" font-size="7.5" font-weight="900" text-anchor="middle" fill="#2b2f45">AXIO</text><text x="50" y="62" font-size="5.5" font-weight="800" text-anchor="middle" fill="#5b6280">📯 HORN</text><rect x="47" y="4" width="6" height="9" rx="2" fill="#ff5a5f"/></svg>';
    function paintDeck() {
      const d = q('#raceTouch'); S.touch = {};
      const pedal = (k, label) => '<div class="rt-pedal rt-' + k + '" data-k="' + k + '" role="button" aria-label="' + (k === 'gas' ? 'Gas pedal' : 'Brake pedal') + '"><span class="rp-face"><b>' + label + '</b><i></i><i></i><i></i><i></i></span></div>';
      let mid = '';
      if (S.ctrl === 'wheel') mid = '<div class="rt-wheel" id="raceWheel" aria-label="Steering wheel: drag to turn">' + WHEEL_SVG + '</div>';
      else if (S.ctrl === 'buttons') mid = '<div class="rt-arrows"><button type="button" data-k="left" aria-label="Steer left">◀</button><button type="button" class="rt-hornb" data-k="horn" aria-label="Horn">📯</button><button type="button" data-k="right" aria-label="Steer right">▶</button></div>';
      else mid = '<div class="rt-mini"><div class="rt-minihorn" data-k="horn" role="button" aria-label="Horn">' + WHEEL_SVG + '</div><button type="button" id="raceZero" aria-label="Set straight">⟲ straight</button></div>';
      d.className = 'race-touch ctl-' + S.ctrl;
      // steering far left, brake in the middle, gas far right
      d.innerHTML = '<div class="rt-steer">' + mid + '</div><div class="rt-mid"><button type="button" class="rt-boost" data-k="boost" aria-label="e-Boost">⚡ BOOST</button>' + pedal('brake', 'BRAKE') + '</div>' + pedal('gas', 'GAS');
      d.querySelectorAll('[data-k]').forEach(el => {
        const k = el.dataset.k, isPedal = el.classList.contains('rt-pedal');
        const amt = e => { if (!isPedal) return 1; const r = el.getBoundingClientRect(); return clamp(0.45 + 0.75 * (e.clientY - r.top) / r.height, 0.45, 1); };
        const set = v => { S.touch[k] = v; el.classList.toggle('on', !!v); if (isPedal) el.style.setProperty('--p', v || 0); if (k === 'horn') d.classList.toggle('honking', !!v); };
        const on = e => { e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch (x) { /* fine */ } set(amt(e)); if (S.audio) S.audio.resume(); };
        const move = e => { if (S.touch[k]) set(amt(e)); };
        const off = e => { e.preventDefault(); set(0); };
        el.addEventListener('pointerdown', on); el.addEventListener('pointermove', move); el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off); el.addEventListener('lostpointercapture', off);
        el.addEventListener('contextmenu', e => e.preventDefault());
      });
      const z = q('#raceZero'); if (z) z.onclick = () => { S.tiltZero = S.tilt; say('📱 Straight set', 'orb', 700); };
      const w = q('#raceWheel');
      if (w) {
        let a0 = 0, w0 = 0;
        const ang = e => { const r = w.getBoundingClientRect(); return Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180 / Math.PI; };
        const hubHit = e => { const r = w.getBoundingClientRect(); return Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) < r.width * 0.2; };
        let hornId = null;
        const hornOff = e => { if (e.pointerId !== hornId) return false; hornId = null; S.touch.horn = false; d.classList.remove('honking'); return true; };
        w.addEventListener('pointerdown', e => {
          e.preventDefault(); try { w.setPointerCapture(e.pointerId); } catch (x) { /* fine */ }
          if (hubHit(e)) { hornId = e.pointerId; S.touch.horn = true; d.classList.add('honking'); if (S.audio) S.audio.resume(); return; }
          S.wheelPtr = e.pointerId; S.wheelHold = true; a0 = ang(e); w0 = S.wheel;
        });
        ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(t => w.addEventListener(t, e => { hornOff(e); }));
        w.addEventListener('pointermove', e => { if (!S.wheelHold || e.pointerId === hornId || e.pointerId !== S.wheelPtr) return; const r = w.getBoundingClientRect(), off = Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)); if (off < r.width * 0.12) { a0 = NaN; return; } if (a0 !== a0) { a0 = ang(e); w0 = S.wheel; return; } let d = ang(e) - a0; if (d > 180) d -= 360; if (d < -180) d += 360; S.wheel = clamp(w0 + d / 100, -1, 1); });
        const let_go = e => { if (e.pointerId === S.wheelPtr) S.wheelHold = false; };
        w.addEventListener('pointerup', let_go); w.addEventListener('pointercancel', let_go); w.addEventListener('lostpointercapture', let_go);
      }
    }
    // tilt: the left-right lean of the phone, whichever way it is held
    function askTilt() {
      try { const D = root.DeviceOrientationEvent; if (D && typeof D.requestPermission === 'function') D.requestPermission().then(r => { if (r !== 'granted') noTilt(); }).catch(noTilt); } catch (e) { /* old phone */ }
    }
    function noTilt() { setTimeout(() => { if (S.dead || S.tilt != null || S.ctrl !== 'tilt') return; S.ctrl = 'wheel'; store.set('race_ctrl', 'wheel'); paintDeck(); say('No tilt sensor: use the wheel', 'final', 2000); }, 2000); }
    const onTilt = e => {
      if (e.beta == null && e.gamma == null) return;
      const a = (root.screen && root.screen.orientation && root.screen.orientation.angle) || +root.orientation || 0;
      S.tilt = a === 90 ? e.beta : (a === -90 || a === 270) ? -e.beta : a === 180 ? -e.gamma : e.gamma;
      if (S.tiltZero == null) S.tiltZero = S.tilt;
    };
    root.addEventListener('deviceorientation', onTilt); S.cleanup.push(() => root.removeEventListener('deviceorientation', onTilt));
    function tiltSteer() {
      if (S.tilt == null) return null;
      let d = S.tilt - (S.tiltZero || 0); if (Math.abs(d) < 2) return 0; d -= Math.sign(d) * 2;
      const v = clamp(d / 20, -1, 1); return Math.sign(v) * Math.pow(Math.abs(v), 1.3);   // gentle near the centre, sharp at the ends
    }
    const togglePause = () => { if (!S.st || S.st.phase === 'over' || S.mp) return; S.paused = !S.paused; q('#racePause').textContent = S.paused ? '▶' : '⏸'; };
    q('#racePause').onclick = togglePause;
    q('#raceMute').onclick = () => { if (!S.audio) return; S.audio.mute(!S.audio.muted); q('#raceMute').textContent = S.audio.muted ? '🔇' : '🔊'; };
    // full screen: the stage always covers the whole screen itself (iPhone Safari has no full screen for pages),
    // and where the browser allows it, real full screen hides its bars too
    const nativeFs = () => doc.fullscreenElement || doc.webkitFullscreenElement;
    function setFull(on) {
      const box = q('#raceStageBox'), de = doc.documentElement; if (!box) return;
      box.classList.toggle('race-full', on); de.classList.toggle('race-lock', on); q('#raceFull').textContent = on ? '✕' : '⛶';
      try {
        if (on && !nativeFs()) { const req = de.requestFullscreen || de.webkitRequestFullscreen; if (req) Promise.resolve(req.call(de)).then(() => { try { const o = root.screen.orientation; if (o && o.lock) o.lock('landscape').catch(() => {}); } catch (x) { /* fine */ } }).catch(() => {}); }
        if (!on && nativeFs()) { const ex = doc.exitFullscreen || doc.webkitExitFullscreen; if (ex) Promise.resolve(ex.call(doc)).catch(() => {}); }
      } catch (e) { /* not allowed: the covering stage is enough */ }
      S.tiltZero = null; resize(); setTimeout(resize, 300);
    }
    q('#raceFull').onclick = () => setFull(!q('#raceStageBox').classList.contains('race-full'));
    const onFs = () => { if (!nativeFs() && S.wasNative) setFull(false); S.wasNative = !!nativeFs(); resize(); };
    doc.addEventListener('fullscreenchange', onFs); doc.addEventListener('webkitfullscreenchange', onFs);
    S.cleanup.push(() => { doc.removeEventListener('fullscreenchange', onFs); doc.removeEventListener('webkitfullscreenchange', onFs); if (q('#raceStageBox') && q('#raceStageBox').classList.contains('race-full')) setFull(false); doc.documentElement.classList.remove('race-lock'); });
    const onVis = () => { if (doc.hidden && S.audio) S.audio.horn(false); if (doc.hidden && S.st && S.st.phase !== 'over' && !S.paused) togglePause(); };
    doc.addEventListener('visibilitychange', onVis); S.cleanup.push(() => doc.removeEventListener('visibilitychange', onVis));
    const onResize = () => resize(); root.addEventListener('resize', onResize); root.addEventListener('orientationchange', onResize);
    S.cleanup.push(() => { root.removeEventListener('resize', onResize); root.removeEventListener('orientationchange', onResize); });

    function resize() {
      const cv = q('#raceCanvas'), box = q('#raceStageBox'); if (!cv || !box) return;
      const full = box.classList.contains('race-full'), W = box.clientWidth || 360, deck = q('#raceTouch'), dh = deck && deck.offsetHeight ? deck.offsetHeight : 0;
      const vh = root.innerHeight, land = root.innerWidth > vh;
      const H = full ? (land ? vh : vh - dh) : Math.round(Math.min(W * (W < 620 ? 1.15 : 0.62), root.innerHeight * (W < 620 ? 0.62 : 0.8)));
      const dpr = Math.min(2, root.devicePixelRatio || 1, Math.sqrt(1600000 / (W * H)));
      cv.style.height = H + 'px'; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); S.W = W; S.H = H; S.dpr = dpr; S.back = null; box.style.setProperty('--rh', H + 'px'); box.style.setProperty('--deck', dh + 'px');
    }

    // ---- events from the race: sound, messages and little effects ----
    function say(text, cls, ms) { S.msg = { text: text, cls: cls || '', t: performance.now(), ms: ms || 1100 }; }
    function handle(e) {
      const A = S.audio, st = S.st;
      if (e.t === 'count') { say(String(e.n), 'count', 900); if (A) A.beep(440, 0.18); }
      else if (e.t === 'go') { say('GO!', 'go', 900); if (A) A.beep(880, 0.4); }
      else if (e.t === 'lap') { const final = e.lap === st.laps - 1; say(final ? 'FINAL LAP!' : 'LAP ' + (e.lap + 1), final ? 'final' : '', 1300); if (A) A.beep(final ? 990 : 740, 0.2, 'triangle'); checkBest(e.time); }
      else if (e.t === 'finish') { const pos = standings(st).indexOf(st.cars[0]) + 1; say(pos === 1 ? '🏆 YOU WIN!' : 'FINISH · ' + ord(pos), pos === 1 ? 'go' : 'final', 3000); if (A) A.zap(); }
      else if (e.t === 'over') showOver();
      else if (e.t === 'crash' || e.t === 'bump') { if (A) A.thump(); burst(e.t === 'crash' ? 18 : 10, e.t === 'crash' ? '#ffb347' : '#fff3a0'); if (root.navigator && navigator.vibrate) try { navigator.vibrate(e.t === 'crash' ? 120 : 50); } catch (x) { /* no */ } }
      else if (e.t === 'orb') { if (A) A.zap(); say('+⚡ battery', 'orb', 800); burst(14, '#6cc8ff'); }
      else if (e.t === 'engine') { /* the engine sound fades in by itself */ }
      else if (e.t === 'shift' && e.up && A) A.beep(220 + e.gear * 40, 0.04, 'sawtooth');
    }
    function checkBest(time) {
      const key = 'race_best_' + S.st.track.id; let b = null; try { b = JSON.parse(store.get(key) || 'null'); } catch (x) { b = null; }
      if (!b || time < b.lap) { b = Object.assign(b || {}, { lap: time }); store.set(key, JSON.stringify(b)); if (S.st.cars[0].laps.length > 0) { S.newBest = true; setTimeout(() => say('⭐ NEW BEST LAP ' + fmt(time), 'orb', 1500), 1300); } }
    }
    function burst(n, color) { if (reduced()) return; for (let i = 0; i < n; i++) S.fx.push({ x: S.W / 2 + (Math.random() - 0.5) * S.W * 0.2, y: S.H * 0.86, vx: (Math.random() - 0.5) * 380, vy: -120 - Math.random() * 260, life: 0.6 + Math.random() * 0.4, c: color, r: 2 + Math.random() * 3 }); }

    function showOver() {
      const st = S.st, box = q('#raceOver'), list = standings(st), me = st.cars[0], pos = list.indexOf(me) + 1;
      const key = 'race_best_' + st.track.id; let b = null; try { b = JSON.parse(store.get(key) || 'null') || {}; } catch (x) { b = {}; }
      let rec = false; if (!S.mp && me.fin && (!b.race || me.fin < b.race)) { b.race = me.fin; rec = true; store.set(key, JSON.stringify(b)); }
      if (S.mp) rec = false;
      let h = '<div class="ro-card"><div class="ro-pos">' + (pos === 1 ? '🏆' : pos === 2 ? '🥈' : pos === 3 ? '🥉' : '🏁') + ' ' + ord(pos) + ' place</div>';
      h += '<div class="ro-sub">' + st.track.def.name + ' · ' + st.laps + ' laps' + (rec ? ' · <b>⭐ new record!</b>' : '') + '</div><ol class="ro-list">';
      list.forEach(c => { const best = c.laps.length ? Math.min.apply(null, c.laps) : null; h += '<li class="' + (c.me ? 'me' : '') + '"><i style="background:' + c.color + '"></i><span>' + esc(c.me ? c.name + ' (you)' : c.name) + '</span><b>' + (c.fin ? fmt(c.fin) : '~' + fmt(etaOf(st, c))) + '</b><small>' + (best ? 'best ' + fmt(best) : '') + '</small></li>'; });
      if (S.mp) {
        if (S.mp.bet) h += '</ol><p class="ro-bet">🤝 ' + (pos === 1 ? 'You win the bet: ' : 'Bet: ') + esc(S.mp.bet) + '</p><ol class="hidden">';
        h += '</ol><div class="ro-btns"><button type="button" class="btn btn-primary" id="raceAgain">🔁 Rematch</button><button type="button" class="btn btn-subtle" id="raceHome">🏠 Menu</button></div></div>';
        box.innerHTML = h; box.classList.remove('hidden');
        q('#raceAgain').onclick = () => { if (S.mp.onAgain) S.mp.onAgain(); };
        q('#raceHome').onclick = () => { if (S.mp.onMenu) S.mp.onMenu(); };
        if (pos === 1 && opts.celebrate) opts.celebrate();
        return;
      }
      h += '</ol><div class="ro-btns"><button type="button" class="btn btn-primary" id="raceAgain">🔁 Race again</button><button type="button" class="btn btn-subtle" id="raceMenu">🗺️ Change track</button></div></div>';
      box.innerHTML = h; box.classList.remove('hidden');
      q('#raceAgain').onclick = begin; q('#raceMenu').onclick = () => { cancelAnimationFrame(S.raf); if (S.audio) { S.audio.update(st.cars[0], false); S.audio.horn(false); } paintSetup(); };
      if (pos === 1 && opts.celebrate) opts.celebrate();
    }
    const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

    // ---- the loop ----
    function frame(now) {
      if (S.dead) return; S.raf = requestAnimationFrame(frame);
      const st = S.st; if (!st) return;
      const dt = S.lastT ? Math.min(0.1, (now - S.lastT) / 1000) : 0; S.lastT = now;
      const keyed = S.keys.left || S.keys.right || S.touch.left || S.touch.right;
      const input = { horn: !!(S.keys.horn || S.touch.horn), left: S.keys.left || S.touch.left, right: S.keys.right || S.touch.right, brake: Math.max(S.keys.brake ? 1 : 0, S.touch.brake || 0), boost: !!(S.keys.boost || S.touch.boost) };
      input.gas = Math.max(S.keys.gas ? 1 : 0, S.touch.gas || 0, S.autoGas && !input.brake ? 1 : 0);
      if (!S.wheelHold && S.wheel) S.wheel = Math.abs(S.wheel) < 0.02 ? 0 : S.wheel * Math.pow(0.002, dt);   // the wheel springs back
      if (!keyed && isTouch()) { if (S.ctrl === 'wheel') input.steer = S.wheel; else if (S.ctrl === 'tilt') { const t = tiltSteer(); if (t != null) input.steer = t; } }
      const wv = q('#raceWheel svg') || q('.rt-minihorn svg'); if (wv) wv.style.transform = 'rotate(' + Math.round((S.ctrl === 'wheel' ? S.wheel : st.cars[0].steer) * 110) + 'deg)';
      netTick(now);
      if (!S.paused && st.phase !== 'over') { S.acc += dt; let n = 0; while (S.acc >= STEP && n++ < 8) { step(st, STEP, input); S.acc -= STEP; } }
      while (st.ev.length) handle(st.ev.shift());
      if (S.audio) { S.audio.update(st.cars[0], !S.paused && st.phase !== 'countdown' && st.phase !== 'over'); S.audio.horn(input.horn && !S.paused); }
      if (input.horn && !S.hornWas && st.phase !== 'countdown') say('📯 Beep beep!', 'orb', 600); S.hornWas = input.horn;
      render(dt);
    }

    function render(dt) {
      const cv = q('#raceCanvas'); if (!cv) return; const ctx = cv.getContext('2d'), st = S.st, th = S.th, tr = st.track, W = S.W, H = S.H, P = st.cars[0];
      ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
      const segs = tr.segs, N = segs.length, L = tr.L;
      const camH = 1000 + (W < 620 ? 250 : 0), fov = 100, camD = 1 / Math.tan((fov / 2) * Math.PI / 180), pz = camH * camD, drawN = W < 620 ? 180 : 240;
      const camZ = mod(P.dist - pz, L), base = segAt(tr, camZ), basePct = mod(camZ, SEG) / SEG;
      const pSeg = segAt(tr, P.dist), pPct = mod(P.dist, SEG) / SEG, pY = pSeg.p1.world.y + (pSeg.p2.world.y - pSeg.p1.world.y) * pPct;
      const pct = P.speed / MAX, rm = reduced();
      // camera lean into the curves and a shake on bumps
      ctx.save();
      if (!rm) {
        const tilt = (-P.steer * 0.012 - pSeg.curve * pct * 0.006), sh = st.shake * 6;
        ctx.translate(W / 2 + (Math.random() - 0.5) * sh, H / 2 + (Math.random() - 0.5) * sh); ctx.rotate(tilt); ctx.scale(1.05, 1.05); ctx.translate(-W / 2, -H / 2);
      }
      // sky
      const sky = ctx.createLinearGradient(0, 0, 0, H * 0.6); sky.addColorStop(0, th.sky[0]); sky.addColorStop(0.6, th.sky[1]); sky.addColorStop(1, th.sky[2]);
      ctx.fillStyle = sky; ctx.fillRect(-W * 0.1, -H * 0.1, W * 1.2, H * 1.2);
      S.bgOff = mod(S.bgOff + pSeg.curve * pct * dt * 0.06, 1);
      const sunX = W * (0.72 - S.bgOff * 0.4 + (S.bgOff > 0.5 ? 0 : 0)), sunY = H * (th.night ? 0.12 : 0.2);
      ctx.save(); ctx.globalCompositeOperation = th.night ? 'source-over' : 'lighter'; const sg = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, H * 0.2); sg.addColorStop(0, th.sun); sg.addColorStop(0.25, th.sun); sg.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = sg; ctx.fillRect(sunX - H * 0.2, sunY - H * 0.2, H * 0.4, H * 0.4); ctx.restore();
      if (th.night) { ctx.fillStyle = 'rgba(255,255,255,.8)'; const sr = rng(5); for (let i = 0; i < 70; i++) { const sx = mod(sr() * W * 1.2 - S.bgOff * W * 0.4, W * 1.2) - W * 0.1; ctx.fillRect(sx, sr() * H * 0.4, 1.4, 1.4); } }
      // far layer, scrolling with the curves
      if (!S.back) S.back = makeBack(th, tr.def.theme, W, H);
      const bw = S.back.width, bh = S.back.height, horizon = H * 0.5 + 2, ox = -mod(S.bgOff * bw, bw / 2) * (W * 2 / bw);
      const dw = W * 2, dh = bh * (dw / bw);
      ctx.drawImage(S.back, ox, horizon - dh + H * 0.03, dw, dh); ctx.drawImage(S.back, ox + dw, horizon - dh + H * 0.03, dw, dh);
      ctx.fillStyle = th.grass[1]; ctx.fillRect(-W * 0.1, horizon + H * 0.03 - 1, W * 1.2, H);
      // the road, front to back
      let maxy = H, x = 0, dx = -(base.curve * basePct);
      const project = (p, cx, cy, cz) => {
        const c = p.camera; c.x = (0) - cx; c.y = (p.world.y || 0) - cy; c.z = p.world.z - cz;
        const s = p.screen; s.scale = camD / c.z; s.x = Math.round(W / 2 + s.scale * c.x * W / 2); s.y = Math.round(H / 2 - s.scale * c.y * H / 2); s.w = Math.round(s.scale * ROAD_W * W / 2);
      };
      const fogOf = (d) => 1 / Math.pow(Math.E, d * d * 4.2);
      for (let n = 0; n < drawN; n++) {
        const seg = segs[(base.index + n) % N], looped = seg.index < base.index, zoff = camZ - (looped ? L : 0);
        seg.fog = fogOf(n / drawN); seg.clip = maxy;
        project(seg.p1, P.x * ROAD_W - x, pY + camH, zoff); project(seg.p2, P.x * ROAD_W - x - dx, pY + camH, zoff);
        x += dx; dx += seg.curve;
        const a = seg.p1.screen, b = { x: seg.p2.screen.x, y: seg.p2.screen.y - 1, w: seg.p2.screen.w };
        if (seg.p1.camera.z <= camD || b.y + 1 >= a.y || b.y + 1 >= maxy) continue;
        const dark = seg.dark, r1 = a.w / Math.max(6, 2 * LANES), r2 = b.w / Math.max(6, 2 * LANES);
        ctx.fillStyle = th.grass[dark]; ctx.fillRect(-W * 0.1, b.y, W * 1.2, a.y - 1 - b.y + (n === 0 ? H : 0));
        poly(ctx, [a.x - a.w - r1, a.y, a.x - a.w, a.y, b.x - b.w, b.y, b.x - b.w - r2, b.y], th.rumble[dark]);
        poly(ctx, [a.x + a.w + r1, a.y, a.x + a.w, a.y, b.x + b.w, b.y, b.x + b.w + r2, b.y], th.rumble[dark]);
        poly(ctx, [a.x - a.w, a.y, a.x + a.w, a.y, b.x + b.w, b.y, b.x - b.w, b.y], th.road[dark]);
        if (!dark) { const l1 = a.w / 32, l2 = b.w / 32; for (let k = 1; k < LANES; k++) { const lx1 = a.x - a.w + a.w * 2 / LANES * k, lx2 = b.x - b.w + b.w * 2 / LANES * k; poly(ctx, [lx1 - l1 / 2, a.y, lx1 + l1 / 2, a.y, lx2 + l2 / 2, b.y, lx2 - l2 / 2, b.y], th.lane); } }
        if (seg.index < 4) { // the start / finish line: a chequered strip
          const cells = 12; for (let k = 0; k < cells; k++) poly(ctx, [a.x - a.w + a.w * 2 * k / cells, a.y, a.x - a.w + a.w * 2 * (k + 1) / cells, a.y, b.x - b.w + b.w * 2 * (k + 1) / cells, b.y, b.x - b.w + b.w * 2 * k / cells, b.y], (k + seg.index) % 2 ? '#111' : '#fff');
        }
        if (seg.fog < 1) { ctx.globalAlpha = 1 - seg.fog; ctx.fillStyle = th.fog; ctx.fillRect(-W * 0.1, b.y, W * 1.2, a.y - 1 - b.y); ctx.globalAlpha = 1; }
        maxy = b.y + 1;
      }
      // cars, by segment
      const bySeg = {}, all = st.cars.slice(1).concat(st.traffic);
      all.forEach(c => { const i = Math.floor(mod(c.dist, L) / SEG) % N; (bySeg[i] = bySeg[i] || []).push(c); });
      for (let n = drawN - 1; n > 0; n--) {
        const seg = segs[(base.index + n) % N]; if (!seg.p1.screen.scale || seg.p1.camera.z <= camD) continue;
        const clipY = seg.clip; ctx.save(); ctx.beginPath(); ctx.rect(-W * 0.1, -H * 0.1, W * 1.2, clipY + H * 0.1); ctx.clip();
        for (const sp of seg.sprites) {
          if (sp.type === 'orb' && sp.taken === P.lap) continue;
          const [sw, shh] = SPRITES[sp.type], sc = seg.p1.screen.scale, w = sc * sw * W / 2, h = sc * shh * W / 2;
          const sx = seg.p1.screen.x + sc * sp.offset * ROAD_W * W / 2, ox2 = sp.type === 'orb' ? -w / 2 : sp.offset < 0 ? -w : 0;
          drawSprite(ctx, sp, sx + ox2, seg.p1.screen.y, w, h, th, st.t);
        }
        (bySeg[seg.index] || []).forEach(c => {
          const pc = mod(c.dist, SEG) / SEG, s1 = seg.p1.screen, s2 = seg.p2.screen, sc = s1.scale + (s2.scale - s1.scale) * pc;
          const cx = s1.x + (s2.x - s1.x) * pc + sc * c.x * ROAD_W * W / 2, cy = s1.y + (s2.y - s1.y) * pc;
          drawCar(ctx, cx, cy, sc * CAR_W * W / 2, c, th.night, c.steer || 0);
          const cw = sc * CAR_W * W / 2;
          if (st.mp && c.human && cw > 26) {   // a friend's car: their name above it
            const fs = Math.max(10, Math.min(16, cw * 0.14)); ctx.font = '800 ' + Math.round(fs) + 'px system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            const tw = ctx.measureText(c.name).width + 12, ty = cy - cw * 0.62 - fs; ctx.fillStyle = 'rgba(20,24,40,.72)'; rrect(ctx, cx - tw / 2, ty - fs * 0.75, tw, fs * 1.5, fs * 0.6); ctx.fill();
            ctx.fillStyle = '#fff'; ctx.fillText(c.name, cx, ty); if (c.horn) { ctx.font = Math.round(fs * 1.3) + 'px system-ui'; ctx.fillText('📯', cx + tw / 2 + fs, ty); }
          }
        });
        ctx.restore();
      }
      // headlights at night
      if (th.night) { ctx.save(); ctx.globalCompositeOperation = 'lighter'; const hg = ctx.createRadialGradient(W / 2, H * 0.78, 0, W / 2, H * 0.7, W * 0.5); hg.addColorStop(0, 'rgba(255,240,200,.22)'); hg.addColorStop(1, 'rgba(255,240,200,0)'); ctx.fillStyle = hg; poly(ctx, [W * 0.36, H * 0.86, W * 0.64, H * 0.86, W * 0.9, H * 0.55, W * 0.1, H * 0.55]); ctx.fill(); ctx.restore(); }
      // speed lines when fast or boosting
      if (!rm && (P.boost || pct > 0.9)) {
        ctx.save(); ctx.strokeStyle = P.boost ? 'rgba(140,210,255,.55)' : 'rgba(255,255,255,.28)'; ctx.lineWidth = 2;
        for (let i = 0; i < (P.boost ? 26 : 12); i++) { const a = Math.random() * Math.PI * 2, r1 = W * (0.3 + Math.random() * 0.2), r2 = r1 + W * 0.12; ctx.beginPath(); ctx.moveTo(W / 2 + Math.cos(a) * r1, H * 0.5 + Math.sin(a) * r1 * 0.7); ctx.lineTo(W / 2 + Math.cos(a) * r2, H * 0.5 + Math.sin(a) * r2 * 0.7); ctx.stroke(); }
        ctx.restore();
      }
      // your car
      const py = pSeg.p1.camera.y + (pSeg.p2.camera.y - pSeg.p1.camera.y) * pPct, carW = CAR_W * (camD / pz) * W / 2;
      const carY = H * 0.93 - (py ? 0 : 0);
      const bounce = P.off && !rm ? (Math.random() - 0.5) * carW * 0.03 : Math.sin(st.t * 30) * carW * 0.002 * pct;
      if (P.off && P.speed > 0 && !rm && Math.random() < 0.6) S.fx.push({ x: W / 2 + (Math.random() - 0.5) * carW, y: carY - 4, vx: (Math.random() - 0.5) * 120, vy: -40 - Math.random() * 60, life: 0.5, c: th.night ? '#556' : '#c8a06a', r: 3 + Math.random() * 4 });
      if (P.boost && !rm) for (let k = 0; k < 2; k++) S.fx.push({ x: W / 2 + (Math.random() - 0.5) * carW * 0.7, y: carY - carW * 0.05, vx: (Math.random() - 0.5) * 60, vy: 60 + Math.random() * 80, life: 0.35, c: '#7cc8ff', r: 2 + Math.random() * 2.5 });
      if (P.mode === 'HYBRID' && P.braking === false && pct > 0.05 && pct < 0.5 && !rm && Math.random() < 0.15) S.fx.push({ x: W / 2 + carW * 0.3, y: carY - carW * 0.06, vx: 20, vy: 30, life: 0.5, c: 'rgba(200,200,210,.5)', r: 3 });
      drawCar(ctx, W / 2, carY + bounce, carW, P, th.night, P.steer);
      // little particles
      S.fx = S.fx.filter(f => (f.life -= dt) > 0);
      S.fx.forEach(f => { f.x += f.vx * dt; f.y += f.vy * dt; f.vy += 400 * dt; ctx.globalAlpha = Math.min(1, f.life * 2); ctx.fillStyle = f.c; ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill(); });
      ctx.globalAlpha = 1;
      ctx.restore();
      hud(ctx, W, H);
    }

    function hud(ctx, W, H) {
      const st = S.st, P = st.cars[0], small = W < 620, list = standings(st), pos = list.indexOf(P) + 1;
      if (st.phase === 'grid') {
        const humans = st.cars.filter(c => !c.ai && !c.net || c.human), here = S.mp && S.mp.isHost ? humans.filter(c => c.me || c.seenAt).length : 0;
        ctx.fillStyle = 'rgba(20,24,40,.55)'; rrect(ctx, W / 2 - Math.min(W * 0.45, 230), H * 0.36, Math.min(W * 0.9, 460), 76, 18); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '900 ' + (small ? 18 : 22) + 'px system-ui,sans-serif';
        ctx.fillText('🏁 Waiting for the drivers' + '.'.repeat(1 + Math.floor(st.t * 2 + performance.now() / 500) % 3), W / 2, H * 0.36 + 28);
        ctx.font = '700 ' + (small ? 12 : 14) + 'px system-ui,sans-serif'; ctx.fillText(S.mp && S.mp.isHost ? here + ' of ' + humans.length + ' on the grid' : 'Connecting to the host', W / 2, H * 0.36 + 54);
      }
      const pad = small ? 10 : 16, f = small ? 1 : 1.25;
      const glass = (x, y, w, h) => { ctx.fillStyle = 'rgba(255,255,255,.78)'; rrect(ctx, x, y, w, h, 14); ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 1; ctx.stroke(); };
      // position, lap, time
      glass(pad, pad, 118 * f, 74 * f);
      ctx.fillStyle = '#3b2f9a'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.font = '900 ' + Math.round(30 * f) + 'px system-ui,sans-serif'; ctx.fillText(ord(pos), pad + 12, pad + 34 * f); const pw = ctx.measureText(ord(pos)).width;
      ctx.font = '700 ' + Math.round(12 * f) + 'px system-ui,sans-serif'; ctx.fillStyle = '#5b6475'; ctx.fillText('/ ' + st.cars.length, pad + 16 + pw, pad + 34 * f);
      ctx.fillText('LAP ' + Math.min(st.laps, Math.max(1, P.lap + 1)) + '/' + st.laps + '  ' + fmt(st.raceT - P.lapStart), pad + 12, pad + 56 * f);
      ctx.fillText('Race ' + fmt(st.raceT), pad + 12, pad + 69 * f);
      // the race strip: everyone's progress
      const sx = pad + 130 * f, sw = W - sx - (small ? 120 : 170) - pad, sy = pad + 10;
      if (sw > 60) {
        glass(sx, sy, sw, 22); const total = st.laps * st.track.L;
        ctx.fillStyle = 'rgba(59,47,154,.15)'; ctx.fillRect(sx + 10, sy + 10, sw - 20, 3);
        for (let k = 1; k < st.laps; k++) { ctx.fillStyle = 'rgba(59,47,154,.35)'; ctx.fillRect(sx + 10 + (sw - 20) * k / st.laps - 1, sy + 6, 2, 11); }
        st.cars.slice().reverse().forEach(c => { const p = clamp(c.dist / total, 0, 1); ctx.fillStyle = c.color; ctx.strokeStyle = c.me ? '#3b2f9a' : '#fff'; ctx.lineWidth = c.me ? 3 : 1.5; ctx.beginPath(); ctx.arc(sx + 10 + (sw - 20) * p, sy + 11, c.me ? 7 : 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); });
        ctx.font = '800 10px system-ui,sans-serif'; ctx.fillStyle = '#3b2f9a'; ctx.textAlign = 'right'; ctx.fillText('🏁', sx + sw - 2, sy + 15);
      }
      // speedometer
      const R = small ? 46 : 64, gx = W - pad - R - 6, gy = pad + R + 6, kmh = Math.round(kmhOf(P.speed));
      glass(gx - R - 6, pad, R * 2 + 12, R * 2 + (small ? 34 : 40));
      const a0 = Math.PI * 0.8, a1 = Math.PI * 2.2, maxK = 250;
      ctx.lineCap = 'round'; ctx.lineWidth = small ? 6 : 8; ctx.strokeStyle = 'rgba(59,47,154,.14)'; ctx.beginPath(); ctx.arc(gx, gy, R - 6, a0, a1); ctx.stroke();
      const ga = ctx.createLinearGradient(gx - R, 0, gx + R, 0); ga.addColorStop(0, '#5b7cfa'); ga.addColorStop(0.6, '#8a63ff'); ga.addColorStop(1, P.boost ? '#2fd0ff' : '#ff5c7a');
      ctx.strokeStyle = ga; ctx.beginPath(); ctx.arc(gx, gy, R - 6, a0, a0 + (a1 - a0) * clamp(kmh / maxK, 0, 1)); ctx.stroke();
      ctx.textAlign = 'center'; ctx.fillStyle = '#14213d'; ctx.font = '900 ' + (small ? 22 : 30) + 'px system-ui,sans-serif'; ctx.fillText(String(kmh), gx, gy + 4);
      ctx.font = '700 ' + (small ? 9 : 11) + 'px system-ui,sans-serif'; ctx.fillStyle = '#5b6475'; ctx.fillText('km/h', gx, gy + (small ? 15 : 19));
      ctx.font = '900 ' + (small ? 13 : 16) + 'px system-ui,sans-serif'; ctx.fillStyle = '#3b2f9a'; ctx.fillText('D' + P.gear, gx, gy - R * 0.42);
      // battery and mode
      const by = gy + R - (small ? 2 : 0), bw2 = R * 1.6;
      ctx.fillStyle = 'rgba(20,33,61,.12)'; rrect(ctx, gx - bw2 / 2, by, bw2, 8, 4); ctx.fill();
      const bc = P.batt > 0.3 ? '#2bc48a' : P.batt > 0.12 ? '#ffb020' : '#ff5c7a'; ctx.fillStyle = bc; rrect(ctx, gx - bw2 / 2, by, Math.max(6, bw2 * P.batt), 8, 4); ctx.fill();
      const mc = { EV: '#18b27a', HYBRID: '#2f86ff', BOOST: '#00b8ff' }[P.mode];
      ctx.font = '900 ' + (small ? 9 : 10) + 'px system-ui,sans-serif'; const mw = ctx.measureText(P.mode).width + 12;
      ctx.fillStyle = mc; rrect(ctx, gx - mw / 2, by + 11, mw, small ? 13 : 15, 7); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillText(P.mode, gx, by + (small ? 21 : 22));
      // countdown lights
      if (st.phase === 'countdown') {
        const n = Math.ceil(st.count), cw = Math.min(W * 0.5, 220), cx = W / 2 - cw / 2, cy = H * 0.24;
        ctx.fillStyle = 'rgba(20,24,40,.85)'; rrect(ctx, cx, cy, cw, cw * 0.34, 16); ctx.fill();
        for (let k = 0; k < 3; k++) { const on = 3 - k >= n && n <= 3; ctx.save(); if (on) { ctx.shadowColor = '#ff3b3b'; ctx.shadowBlur = 18; } ctx.fillStyle = on ? '#ff3b3b' : '#3a3f52'; ctx.beginPath(); ctx.arc(cx + cw * (0.2 + k * 0.3), cy + cw * 0.17, cw * 0.1, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
      }
      // big messages
      if (S.msg) {
        const m = S.msg, age = (performance.now() - m.t) / m.ms; if (age > 1) S.msg = null; else {
          const k = age < 0.15 ? age / 0.15 : 1, sc = (age < 0.15 ? 0.5 + k * 0.7 : 1.2 - Math.min(0.2, (age - 0.15) * 0.4)), al = age > 0.8 ? (1 - age) / 0.2 : 1;
          ctx.save(); ctx.globalAlpha = al; ctx.translate(W / 2, H * (m.cls === 'count' ? 0.45 : 0.4)); ctx.scale(sc, sc);
          const size = m.cls === 'count' || m.cls === 'go' ? Math.min(W * 0.16, 96) : Math.min(W * 0.075, 44);
          ctx.font = '900 ' + size + 'px system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.lineWidth = size * 0.14; ctx.strokeStyle = m.cls === 'orb' ? '#0b5fa8' : m.cls === 'final' ? '#b3261e' : '#3b2f9a'; ctx.strokeText(m.text, 0, 0);
          ctx.fillStyle = m.cls === 'go' ? '#7dffb3' : m.cls === 'orb' ? '#c9ecff' : m.cls === 'final' ? '#ffe08a' : '#fff'; ctx.fillText(m.text, 0, 0); ctx.restore();
        }
      }
      if (S.paused) { ctx.fillStyle = 'rgba(20,24,40,.55)'; ctx.fillRect(0, 0, W, H); ctx.fillStyle = '#fff'; ctx.font = '900 ' + Math.min(W * 0.1, 56) + 'px system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('⏸ Paused', W / 2, H / 2); }
    }
  }

  root.HubRace = { open: open, stop: stop, recv: (k, m) => { if (cur && cur.recv) cur.recv(k, m); }, isMatch: id => !!(cur && cur.mp && cur.mp.gid === id), state: () => (cur ? cur.st : null), ui: () => cur };   // state: for the browser tests
})(typeof window !== 'undefined' ? window : this);
