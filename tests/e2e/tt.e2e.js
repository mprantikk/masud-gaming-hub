/**
 * End-to-end: table tennis between two browsers (host + friend) over a real peer-to-peer connection.
 * The friend opens the invite link, takes the seat and plays like a person: it moves its paddle to where the ball
 * will cross and serves when it is its turn. The host does nothing, so a robot plays for the host.
 * Checks that the live channel works both ways: the friend gets the rally, and the host takes the friend's hits.
 * Run: npm run build && node tests/e2e/tt.e2e.js     (TT_MODE=TEAM for 2 vs 2)
 */
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const { chromium } = require('playwright');
const { ExpressPeerServer } = require('peer');
const express = require('express');

const DOCS = path.join(__dirname, '../../docs'), WEB = 8082, PEER = 9002;
const Q = '?peerserver=127.0.0.1:' + PEER;
const SHOTS = process.env.TT_SHOTS || '', MODE = process.env.TT_MODE || 'CLASSIC';   // TT_MODE=TEAM plays 2 vs 2

function serve() {
  return new Promise(r => {
    const s = http.createServer((req, res) => {
      const f = path.join(DOCS, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
      if (!f.startsWith(DOCS) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); fs.createReadStream(f).pipe(res);
    }).listen(WEB, '127.0.0.1', () => r(s));
  });
}
const wait = (page, expr, ms) => page.waitForFunction(expr, null, { timeout: ms || 20000 });

(async () => {
  const web = await serve();
  const app = express(), peerHttp = app.listen(PEER, '127.0.0.1'); app.use('/', ExpressPeerServer(peerHttp, { path: '/' }));
  const browser = await chromium.launch();
  const errors = [];
  async function open(name, vp) {
    const ctx = await browser.newContext({ viewport: vp || { width: 420, height: 820 } }), page = await ctx.newPage();
    page.on('pageerror', e => errors.push(name + ': ' + e.message));
    page.on('console', m => { if (/tt frame/.test(m.text())) errors.push(name + ': ' + m.text()); if (process.env.E2E_DEBUG) console.log('  [' + name + ']', m.text().slice(0, 200)); });
    return page;
  }
  let code = 0;
  try {
    const A = await open('host', { width: 1100, height: 800 });
    await A.goto('http://127.0.0.1:' + WEB + '/' + Q);
    await A.fill('#gateName', 'Masud'); await A.click('text=Let\'s play');
    await wait(A, () => /Online/.test(document.getElementById('netNote').textContent));
    await A.evaluate(team => {
      showLobby('tt'); document.getElementById('ttBest').value = '1';
      if (team) { document.getElementById('ttMode').value = 'TEAM'; lobbyChanged(); lobby.slots[1].kind = 'bot'; lobby.slots[2].kind = 'bot'; }   // 2v2: the friend is an opponent, robots fill the rest
    }, MODE === 'TEAM');
    await A.click('text=Create match');
    await wait(A, () => !document.getElementById('room').classList.contains('hidden'));
    const link = await A.inputValue('#roomLink');
    console.log('host created', link);
    await A.evaluate(() => { window.__rh = 0; const o = TTPhys.remoteHit; TTPhys.remoteHit = function () { const r = o.apply(this, arguments); if (r) window.__rh++; return r; }; });

    const B = await open('friend');
    await B.goto(link + '&peerserver=127.0.0.1:' + PEER);
    await B.fill('#gateName', 'Rafi'); await B.click('text=Let\'s play');
    await wait(B, () => game && game.status === 'LOBBY');
    await B.click('#roomActions >> text=Take a seat');
    await wait(B, () => game && game.status === 'ACTIVE' && !document.getElementById('ttView').classList.contains('hidden'));
    await wait(A, () => game && game.status === 'ACTIVE' && tt && tt.R);
    await wait(B, () => tt && tt.online && tt.L, 15000);
    console.log('friend is live: seat', await B.evaluate(() => tt.seat));

    // the friend plays: follow the ball, serve when it is my serve
    await B.evaluate(() => {
      window.__gh = 0; const o = TTPhys.localStep;
      TTPhys.localStep = function () { const out = o.apply(this, arguments); out.forEach(e => { if (e.k === 'hit' && e.mine) window.__gh++; }); return out; };
      setInterval(() => {
        const s = tt; if (!s || !s.L) return;
        const L = s.L, vy = -1.72;   // my paddle depth in my view
        if (L.ph === 'serve' && L.srv === s.seat) { if (!s._sv || s._sv !== L.rid) { s._sv = L.rid; setTimeout(() => ttServeTap(s), 400); } ttSetView(s, { x: s.view.x, y: vy }); return; }
        let tx = s.view.x;
        if (L.ph === 'rally' && L.nx === s.seat) { const p = TTPhys.predictCross(L.b, s.pad.y, s.team); if (p) { const v = ttW2V(s, p.x, 0); tx = v.x + 0.05; } }
        ttSetView(s, { x: s.view.x + Math.max(-0.12, Math.min(0.12, tx - s.view.x)), y: vy });
      }, 30);
    });
    if (SHOTS) await B.waitForTimeout(3000), await B.screenshot({ path: SHOTS + '/tt-friend.png' }), await A.screenshot({ path: SHOTS + '/tt-host.png' });
    const t0 = Date.now();
    let st = null;
    while (Date.now() - t0 < 75000) {
      await B.waitForTimeout(2000);
      st = {
        friendHits: await B.evaluate(() => window.__gh), hostTook: await A.evaluate(() => window.__rh),
        hostScore: await A.evaluate(() => game.state.score.join('-')), friendScore: await B.evaluate(() => tt ? tt.sc.join('-') : ''),
        rtt: await B.evaluate(() => Math.round(tt.rtt * 1000)), auto: await B.evaluate(() => tt.au.join())
      };
      if (st.friendHits >= (MODE === 'TEAM' ? 4 : 6) && st.hostTook >= (MODE === 'TEAM' ? 4 : 6) && st.hostScore !== '0-0' && st.friendScore === st.hostScore) break;
    }
    console.log('after play:', JSON.stringify(st));
    assert(st.friendHits >= 4, 'the friend returned balls');
    assert(st.hostTook >= st.friendHits - 1, 'the host took the friend’s hits');
    assert.strictEqual(st.auto.split(',')[1], '0', 'the friend plays, not a robot');
    if (MODE === 'TEAM') assert.strictEqual(await A.evaluate(() => tt.n), 4, '4 players');
    const hs = await A.evaluate(() => game.state.score.join('-')), fs2 = await B.evaluate(() => tt.sc.join('-'));
    console.log('score host', hs, 'friend', fs2);
    assert(hs !== '0-0', 'points were played');
    assert.strictEqual(fs2, hs, 'the friend sees the same score');
    if (errors.length) throw new Error('page errors: ' + errors.join(' | '));
    console.log('TT E2E PASS (' + MODE + ')');
  } catch (e) { console.error('TT E2E FAIL:', e.message); code = 1; }
  finally { await browser.close(); web.close(); peerHttp.close(); process.exit(code); }
})();
