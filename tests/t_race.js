// Car race: tracks, the Axio's physics (auto gearbox, hybrid battery, e-Boost), robots, laps and the finish.
const assert = require('assert');
const R = require('../src/race.js');
const drive = (st, secs, input, every) => { for (let i = 0; i < secs * 60; i++) { R.step(st, 1 / 60, typeof input === 'function' ? input(st) : input); if (every) every(st); } };
const keepLane = st => { const P = st.cars[0]; return { gas: true, left: P.x > 0.15, right: P.x < -0.15 }; };

// ---------- tracks ----------
Object.keys(R.TRACKS).forEach(id => {
  const tr = R.buildTrack(id);
  assert(tr.segs.length > 900, id + ' is long enough: ' + tr.segs.length);
  assert(Math.abs(tr.segs[tr.segs.length - 1].p2.world.y) < 1, id + ' ends at the height it starts');
  assert(tr.segs.some(s => s.sprites.some(p => p.type === 'orb')), id + ' has battery pick-ups');
  assert(tr.segs.filter(s => s.sprites.length).length > 100, id + ' has scenery');
});

// ---------- countdown, then the car moves ----------
{
  const st = R.newRace('city', { laps: 2, seed: 3 });
  assert.strictEqual(st.cars.length, 6); assert.strictEqual(st.cars[0].kind, 'axio');
  drive(st, 1, { gas: true }); assert.strictEqual(st.phase, 'countdown'); assert.strictEqual(st.cars[0].speed, 0, 'no moving before GO');
  drive(st, 2.5, { gas: true }); assert.strictEqual(st.phase, 'race');
  assert(st.ev.some(e => e.t === 'go'));
}

// ---------- the auto gearbox and the hybrid: EV at low speed, the engine joins in, gears go up ----------
{
  const st = R.newRace('city', { seed: 4 }); st.phase = 'race'; st.cars.forEach((c, i) => { if (i) c.dist = 99999; });
  const P = st.cars[0]; P.dist = 0; P.batt = 0.6; st.traffic = [];
  R.step(st, 1 / 60, { gas: true }); assert.strictEqual(P.mode, 'EV', 'pulls away on electric power');
  const gears = new Set(); drive(st, 9, keepLane, s => gears.add(s.cars[0].gear));
  assert(P.mode === 'HYBRID', 'the engine joins in at speed: ' + P.mode);
  assert(gears.size >= 5, 'the auto gearbox shifted up through the gears: ' + [...gears]);
  assert(R.kmhOf(P.speed) > 150, 'reaches top speed: ' + R.kmhOf(P.speed));
  assert(R.kmhOf(P.speed) <= R.KMH + 1, 'no faster than top speed without boost');
  // e-Boost: faster, uses the battery
  P.batt = 1; drive(st, 3, s => Object.assign(keepLane(s), { boost: true }));
  assert(R.kmhOf(P.speed) > R.KMH + 20, 'e-Boost goes past top speed: ' + R.kmhOf(P.speed)); assert(P.batt < 0.75, 'and drains the battery: ' + P.batt);
  // braking charges it again
  const b0 = P.batt; drive(st, 1.5, { brake: true }); assert(P.batt > b0, 'regenerative braking charges the battery');
  assert(R.kmhOf(P.speed) < 120, 'and slows the car');
  // an empty battery: no boost
  P.batt = 0; const v0 = P.speed; drive(st, 1, { gas: true, boost: true }); assert(!P.boost, 'no boost on an empty battery');
}

// ---------- off the road: slow, and the scenery stops you ----------
{
  const st = R.newRace('city', { seed: 5 }); st.phase = 'race'; st.traffic = []; st.cars.forEach((c, i) => { if (i) c.dist = 99999; });
  const P = st.cars[0]; P.dist = 2000; P.speed = R.MAX; P.x = 1.8;
  let crashed = false; drive(st, 4, { gas: true }, s => { s.ev.forEach(e => { if (e.t === 'crash') crashed = true; }); s.ev.length = 0; });
  assert(R.kmhOf(P.speed) < 80, 'off the road you go slowly: ' + R.kmhOf(P.speed));
  assert(crashed, 'and you hit the roadside things');
}

// ---------- bumping the car in front ----------
{
  const st = R.newRace('city', { seed: 6 }); st.phase = 'race'; st.traffic = [];
  const P = st.cars[0], O = st.cars[1]; st.cars.forEach((c, i) => { if (i > 1) c.dist = 99999; });
  P.dist = 1000; P.x = 0; P.speed = R.MAX; O.dist = 1300; O.x = 0; O.speed = R.MAX * 0.3; O.line = 0; O.skill = 0.3;
  R.step(st, 1 / 60, { gas: true });
  assert(st.ev.some(e => e.t === 'bump'), 'a bump'); assert(P.speed < R.MAX * 0.4, 'you slow to its speed');
}

// ---------- a battery pick-up ----------
{
  const st = R.newRace('city', { seed: 7 }); st.phase = 'race'; st.traffic = []; st.cars.forEach((c, i) => { if (i) c.dist = 99999; });
  const seg = st.track.segs.find(s => s.sprites.some(p => p.type === 'orb')), orb = seg.sprites.find(p => p.type === 'orb');
  const P = st.cars[0]; P.dist = seg.p1.world.z + 10; P.x = orb.offset; P.batt = 0.2; P.speed = 1000;
  R.step(st, 1 / 60, {}); assert(P.batt > 0.45, 'picks up charge'); assert(st.ev.some(e => e.t === 'orb'));
  P.dist = seg.p1.world.z + 10; R.step(st, 1 / 60, {}); assert.strictEqual(st.ev.filter(e => e.t === 'orb').length, 1, 'once per lap');
}

// ---------- whole races: laps, the finish, robots finish too, positions ----------
['easy', 'normal', 'hard'].forEach((diff, k) => {
  const st = R.newRace(['city', 'night', 'beach'][k], { laps: 2, diff: diff, seed: 10 + k });
  let guard = 0; while (st.phase !== 'over' && guard++ < 60 * 400) R.step(st, 1 / 60, keepLane(st));
  assert.strictEqual(st.phase, 'over', diff + ': the race ends');
  const P = st.cars[0]; assert(P.fin > 0, 'you finished'); assert.strictEqual(P.laps.length, 2, 'two lap times');
  assert(P.fin > 40 && P.fin < 240, 'a sensible race time: ' + P.fin.toFixed(1) + 's');
  const order = R.standings(st); assert.strictEqual(order.length, 6);
  order.forEach((c, i) => { if (i && c.fin && order[i - 1].fin) assert(order[i - 1].fin <= c.fin, 'finish order'); });
  assert(st.ev.some(e => e.t === 'finish'));
  console.log(diff, st.track.def.name, 'you', R.standings(st).indexOf(P) + 1 + '/6 in', P.fin.toFixed(1) + 's');
});
// ---------- the horn: a robot just ahead moves over ----------
{
  const run = horn => {
    const st = R.newRace('city', { laps: 2, seed: 5 }); st.phase = 'race'; st.count = 0;
    const P = st.cars[0], c = st.cars[1]; st.traffic.length = 0; st.cars.slice(2).forEach(o => { o.dist = 40000; });
    P.dist = 1000; P.x = 0; P.speed = R.MAX * 0.5; c.dist = 3000; c.x = 0.05; c.line = 0.05; c.speed = R.MAX * 0.5;
    drive(st, 0.8, { gas: true, horn: horn }); return Math.abs(c.x - P.x);
  };
  const quiet = run(false), loud = run(true);
  assert(loud > quiet + 0.3, 'the horn moves the robot ahead aside: ' + quiet.toFixed(2) + ' -> ' + loud.toFixed(2));
}
console.log('RACE PASS');
