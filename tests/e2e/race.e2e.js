/**
 * End-to-end: a car race between two browsers (host + friend) over a real peer-to-peer connection.
 * The host makes a race with friends, the friend opens the link and takes the seat, both drive.
 * Checks: both wait on the grid and start together, each sees the other's car move, robots drive on both screens,
 * the host ends the race when both have finished, both see the same order, and a rematch takes both to a new race.
 * Run: npm run build && node tests/e2e/race.e2e.js
 */
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const { chromium } = require('playwright');
const { ExpressPeerServer } = require('peer');
const express = require('express');

const DOCS = path.join(__dirname, '../../docs'), WEB = 8083, PEER = 9003;
const Q = '?peerserver=127.0.0.1:' + PEER, SHOTS = process.env.RACE_SHOTS || '';

function serve() {
  return new Promise(r => {
    const s = http.createServer((req, res) => {
      const f = path.join(DOCS, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
      if (!f.startsWith(DOCS) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); fs.createReadStream(f).pipe(res);
    }).listen(WEB, '127.0.0.1', () => r(s));
  });
}
const wait = (page, expr, ms, arg) => page.waitForFunction(expr, arg === undefined ? null : arg, { timeout: ms || 20000 });
const st = page => page.evaluate(() => { const s = HubRace.state(); return s && { ph: s.phase, cars: s.cars.map(c => ({ id: c.id, me: !!c.me, d: Math.round(c.dist), fin: c.fin, x: c.x })), order: s.order || null }; });

(async () => {
  const web = await serve();
  const app = express(), peerHttp = app.listen(PEER, '127.0.0.1'); app.use('/', ExpressPeerServer(peerHttp, { path: '/' }));
  const browser = await chromium.launch();
  const errors = [];
  async function open(name) {
    const ctx = await browser.newContext({ viewport: { width: 900, height: 760 } }), page = await ctx.newPage();
    page.on('pageerror', e => errors.push(name + ': ' + e.message));
    return page;
  }
  let code = 0;
  try {
    const A = await open('host');
    await A.goto('http://127.0.0.1:' + WEB + '/' + Q);
    await A.fill('#gateName', 'Masud'); await A.click('text=Let\'s play');
    await wait(A, () => /Online/.test(document.getElementById('netNote').textContent));
    // from the race screen: "Race with friends" opens the lobby with the track already chosen
    await A.click('text=Car Race'); await A.click('.race-track[data-t="night"]'); await A.selectOption('#raceLaps', '2');
    await A.click('#raceFriends');
    await wait(A, () => !document.getElementById('lobby').classList.contains('hidden'));
    assert.strictEqual(await A.inputValue('#raceTrack'), 'night'); assert.strictEqual(await A.inputValue('#raceLapsL'), '2');
    await A.selectOption('#raceCount', '2');
    await A.click('text=Create match');
    await wait(A, () => !document.getElementById('room').classList.contains('hidden'));
    const link = await A.inputValue('#roomLink');
    console.log('host created', link, '|', await A.textContent('#roomMode'));

    const B = await open('friend');
    await B.goto(link + '&peerserver=127.0.0.1:' + PEER);
    await B.fill('#gateName', 'Rafi'); await B.click('text=Let\'s play');
    await wait(B, () => game && game.status === 'LOBBY');
    await B.click('#roomActions >> text=Take a seat');
    await wait(B, () => !document.getElementById('raceView').classList.contains('hidden') && HubRace.state(), 30000);
    await wait(A, () => !document.getElementById('raceView').classList.contains('hidden') && HubRace.state(), 30000);
    console.log('both on the race screen:', (await st(A)).ph, (await st(B)).ph);
    const a0 = await st(A), b0 = await st(B);
    assert.strictEqual(a0.cars.length, 6, 'six cars'); assert.strictEqual(b0.cars.length, 6);
    assert.deepStrictEqual(a0.cars.map(c => c.id).sort(), b0.cars.map(c => c.id).sort(), 'the same cars on both screens');
    // both start together
    await wait(A, () => HubRace.state().phase === 'race', 30000); await wait(B, () => HubRace.state().phase === 'race', 30000);
    console.log('GO on both');
    if (SHOTS) await B.screenshot({ path: SHOTS + '/mp-start.png' });
    await A.keyboard.down('ArrowUp'); await B.keyboard.down('ArrowUp');
    await A.waitForTimeout(4000);
    const a1 = await st(A), b1 = await st(B);
    const meA = a1.cars.find(c => c.me), meB = b1.cars.find(c => c.me);
    const BonA = a1.cars.find(c => c.id === meB.id), AonB = b1.cars.find(c => c.id === meA.id);
    console.log('host sees friend at', BonA.d, '(friend says', meB.d + ')', '| friend sees host at', AonB.d, '(host says', meA.d + ')');
    assert(Math.abs(BonA.d - meB.d) < 2500 && BonA.d > -3000, 'the host sees the friend drive');
    assert(Math.abs(AonB.d - meA.d) < 2500 && AonB.d > -3000, 'the friend sees the host drive');
    const robotA = a1.cars.find(c => c.id === 'r0'), robotB = b1.cars.find(c => c.id === 'r0');
    assert(robotA.d > 3000 && Math.abs(robotA.d - robotB.d) < 2500, 'robots drive, the same on both screens: ' + robotA.d + ' / ' + robotB.d);
    if (SHOTS) { await A.screenshot({ path: SHOTS + '/mp-host.png' }); await B.screenshot({ path: SHOTS + '/mp-friend.png' }); }
    // jump both to just before the line: the friend first, so the friend wins
    const toLine = (page, back) => page.evaluate(back => { const s = HubRace.state(), P = s.cars[0]; P.dist = s.laps * s.track.L - back; P.lap = s.laps - 1; P.laps = [40]; P.x = 0; P.speed = RaceCore.MAX * 0.9; }, back);
    await toLine(B, 2000); await toLine(A, 9000);
    await wait(A, () => HubRace.state().phase === 'over', 30000); await wait(B, () => HubRace.state().phase === 'over', 30000);
    const a2 = await st(A), b2 = await st(B);
    console.log('order host', a2.order.join(' '), '| friend', b2.order.join(' '));
    assert.deepStrictEqual(a2.order, b2.order, 'the same results on both screens');
    assert.strictEqual(a2.order[0], meB.id, 'the friend won');
    await wait(A, () => !document.getElementById('raceOver').classList.contains('hidden')); await wait(B, () => !document.getElementById('raceOver').classList.contains('hidden'));
    await wait(A, () => game && game.status === 'FINISHED', 20000); await wait(B, () => game && game.status === 'FINISHED', 20000);
    console.log('result:', await A.evaluate(() => game.result), '| winner on friend screen:', await B.textContent('.ro-pos'));
    assert(/Rafi won the race/.test(await A.evaluate(() => game.result)));
    if (SHOTS) await B.screenshot({ path: SHOTS + '/mp-over.png' });
    // rematch from the friend: both go to the new race
    const oldId = await A.evaluate(() => gameId);
    await B.click('#raceAgain');
    await wait(B, id => gameId !== id && HubRace.state() && HubRace.state().phase !== 'over', 30000, oldId);
    await wait(A, id => gameId !== id && HubRace.state() && HubRace.state().phase !== 'over', 30000, oldId);
    console.log('rematch on both:', (await st(A)).ph, (await st(B)).ph);
    assert.deepStrictEqual(errors, [], 'no page errors');
    console.log('RACE E2E PASS');
  } catch (e) { console.error('FAIL', e.message); console.error(errors.join('\n')); code = 1; }
  await browser.close(); web.close(); peerHttp.close(); process.exit(code);
})();
