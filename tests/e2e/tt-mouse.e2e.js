/**
 * End-to-end: a person with a mouse against the robot. It follows the ball and smashes with a quick upward flick as the
 * ball arrives (the flick often leaves the table's picture). Every flick must meet the ball, and no point may be lost by a miss.
 * Run: npm run build && node tests/e2e/tt-mouse.e2e.js
 */
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const assert = require('assert');
const DOCS = path.join(__dirname, '../../docs'), WEB = 8086, SECS = Number(process.env.TT_SECS || 30);
const srv = http.createServer((q, r) => { const f = path.join(DOCS, q.url.split('?')[0].replace(/^\/$/, '/index.html')); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': 'text/html' }); fs.createReadStream(f).pipe(r); }).listen(WEB);
(async () => {
  const br = await chromium.launch(), page = await (await br.newContext({ viewport: { width: 1100, height: 800 } })).newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message));
  await page.goto('http://127.0.0.1:' + WEB + '/?peerserver=127.0.0.1:1');
  await page.fill('#gateName', 'Masud'); await page.click('text=Let\'s play');
  await page.waitForTimeout(800);
  await page.evaluate(() => { showLobby('tt'); document.getElementById('ttBest').value = '7'; });
  await page.click('#botBtn');
  await page.waitForFunction(() => typeof tt !== 'undefined' && tt && tt.R && !document.getElementById('ttView').classList.contains('hidden'), null, { timeout: 20000 });
  await page.evaluate(() => {
    const s = tt, cv = document.getElementById('ttCanvas'), C = TTPhys.C;
    const st = window.__st = { hits: 0, flicks: 0, points: [], lastHits: 0, rid: 0 };
    const send = (type, sx, sy, outside) => {
      const r = cv.getBoundingClientRect(), e = new PointerEvent(type, { pointerType: 'mouse', pointerId: 1, clientX: r.left + sx, clientY: r.top + sy, bubbles: true, cancelable: true });
      (outside ? document.body : cv).dispatchEvent(e);
    };
    let flick = null;
    function frame() {
      const R = s.R, cam = s.cam; requestAnimationFrame(frame); if (!R || !cam) return;
      if (R.ph === 'point' && st.rid !== R.rid) { st.rid = R.rid; st.points.push({ wt: R.wt, why: R.why }); }
      if (R.hitter === 0 && R.hits !== st.lastHits && R.ph === 'rally') { st.lastHits = R.hits; if (R.hits > 1) { st.hits++; if (!st.shots) st.shots = []; if (st.shots.length < 6) st.shots.push({ b: TTPhys.ballArr(R.b), pad: [s.pad.x, s.pad.y, s.pad.vx, s.pad.vy].map(v => +v.toFixed(2)) }); } }
      if (R.ph === 'serve' && R.srv === 0 && !R.toss && Math.random() < 0.05) { const p = ttProj(cam, 0.2, -1.9, C.PAD_Z); send('pointerdown', p.x, p.y); send('pointerup', p.x, p.y); return; }
      if (flick) {   // the flick: 5 frames from where we were to well past the front of the table
        flick.i++; const f = flick.i / 5, sx = flick.x0 + (flick.x1 - flick.x0) * f, sy = flick.y0 + (flick.y1 - flick.y0) * f;
        send('pointermove', sx, sy, sy < 0); if (flick.i >= 5) flick = null; return;
      }
      let tx = 0, ty = -1.9;
      if (R.ph === 'rally' && R.next === 0 && R.b.vy < 0) {
        const pr = TTPhys.predictCross(R.b, -1.85, 0); if (pr) tx = pr.x;
        const tleft = (R.b.y - s.pad.y) / -R.b.vy;
        if (R.bc[0] >= 1 && tleft < 0.11 && tleft > 0 && R.hits !== flick?.h) {
          const a = ttProj(cam, s.pad.x, s.pad.y, C.PAD_Z), b = ttProj(cam, tx + (Math.random() - 0.5) * 0.2, -0.6, C.PAD_Z);
          flick = { i: 0, x0: a.x, y0: a.y, x1: b.x, y1: b.y - 250 * Math.random(), h: R.hits }; st.flicks++; return;
        }
      }
      const p = ttProj(cam, tx, ty, C.PAD_Z); send('pointermove', p.x, p.y);
    }
    requestAnimationFrame(frame);
  });
  await page.waitForTimeout(SECS * 1000);
  const st = await page.evaluate(() => window.__st);
  const lost = st.points.filter(p => p.wt === 1), won = st.points.filter(p => p.wt === 0);
  const why = {}; lost.forEach(p => { why[p.why] = (why[p.why] || 0) + 1; });
  console.log(JSON.stringify({ flicks: st.flicks, myHits: st.hits, points: st.points.length, won: won.length, lostBy: why, errors: errs.slice(0, 3) }));
  assert(!errs.length, 'page errors: ' + errs.join('; '));
  assert(st.flicks >= 8, 'the robot rallied: ' + st.flicks + ' flicks');
  assert(st.hits >= st.flicks - 1, 'every flick meets the ball: ' + st.hits + ' of ' + st.flicks);
  assert(!why['Missed the ball'], 'no point lost by a miss');
  console.log('TT MOUSE E2E PASS');
  await br.close(); srv.close();
})().catch(e => { console.error(e); process.exitCode = 1; srv.close(); process.exit(1); });
