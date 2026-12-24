// Monopoly: starting money, bank loans, trades, borga (lease for a share of the rent), Tea Break jackpot, Jail card.
const assert = require('assert');
const { make } = require('./harness');
const { api, ctx } = make();
['a@x.com', 'b@x.com'].forEach(e => api.login(e, e[0].toUpperCase()));

// ---------- starting money ----------
{
  assert.strictEqual(ctx.monoInit_(2, 'CLASSIC').cash[0], 10000, '৳100 crore by default');
  assert.strictEqual(ctx.monoInit_(2, 'CLASSIC', 10000).cash[1], 10000);
  assert.strictEqual(ctx.monoInit_(2, 'CLASSIC', 777).cash[0], 10000, 'only the offered amounts');
  const r = api.createRoom('a@x.com', { type: 'mono', mode: 'CLASSIC', playerCount: 2, cash: 5000, slots: [{ bot: true }] });
  const g = ctx.must_(r.id); assert.strictEqual(g.state.cash[0], 5000); assert.strictEqual(g.settings.cash, 5000);
  const re = ctx.must_(api.rematch('a@x.com', r.id).id); assert.strictEqual(re.state.cash[0], 5000, 'a rematch keeps it');
}

// ---------- bank loans ----------
{
  const st = ctx.monoInit_(2, 'CLASSIC', 1500);
  assert.strictEqual(ctx.monoLoanLimit_(st, 0), 500, '500 with no places');
  st.owner[39] = 0; assert.strictEqual(ctx.monoLoanLimit_(st, 0), 700, '+ half the price of each place');
  ctx.monoLoan_(st, 0, 600); assert.strictEqual(st.cash[0], 2100); assert.strictEqual(st.loan[0], 600);
  assert.throws(() => ctx.monoLoan_(st, 0, 200), /at most ৳1 crore/);
  assert.strictEqual(ctx.monoWorth_(st, 0), 2100 + 400 - 600, 'the loan counts against your worth');
  // 10% interest when passing START
  st.pos[0] = 38; ctx.monoMoveTo_(st, 0, 2, true); assert.strictEqual(st.cash[0], 2100 + 200 - 60, 'salary minus interest');
  ctx.monoRepay_(st, 0, 600); assert.strictEqual(st.loan[0], 0); assert.strictEqual(st.cash[0], 1640);
  assert.throws(() => ctx.monoRepay_(st, 0, 10), /nothing/);
  // landing right on START pays double
  st.pos[0] = 35; ctx.monoMoveTo_(st, 0, 0, true); assert.strictEqual(st.cash[0], 1640 + 400);
  // buying with a loan
  const b = ctx.monoInit_(2, 'CLASSIC', 1500); b.cash[0] = 300; b.pos[0] = 37; b.dice = [1, 1]; b.turn = 0;
  ctx.monoMoveTo_(b, 0, 39, true); ctx.monoLand_(b, 0, false); assert.strictEqual(b.phase, 'buy', 'can buy with a loan');
  ctx.monoBuy_(b, 0); assert.strictEqual(b.owner[39], 0); assert.strictEqual(b.loan[0], 100); assert.strictEqual(b.cash[0], 0);
  // a payment you cannot make: the bank lends before you go bankrupt
  const c = ctx.monoInit_(2, 'CLASSIC', 1500); c.cash[0] = 100;
  assert(!ctx.monoPay_(c, 0, 1, 400, 'rent'), 'not bankrupt'); assert.strictEqual(c.loan[0], 300); assert.strictEqual(c.cash[1], 1900);
  assert(ctx.monoPay_(c, 0, 1, 5000, 'rent'), 'bankrupt when even the bank will not lend enough'); assert.strictEqual(c.loan[0], 0);
}

// ---------- trades ----------
{
  const st = ctx.monoInit_(3, 'CLASSIC', 1500);
  st.owner[1] = 0; st.owner[3] = 1; st.owner[6] = 1; st.owner[8] = 2;
  const o = ctx.monoOffer_(st, 0, { kind: 'trade', to: 1, give: [1], get: [3], cash: 100 });
  assert.strictEqual(st.offers.length, 1);
  assert.throws(() => ctx.monoAnswer_(st, 2, o.id, true), /not for you/);
  ctx.monoAnswer_(st, 1, o.id, true);
  assert.strictEqual(st.owner[1], 1); assert.strictEqual(st.owner[3], 0); assert.strictEqual(st.cash[0], 1400); assert.strictEqual(st.cash[1], 1600);
  assert.strictEqual(st.offers.length, 0);
  // cash the other way, decline, cancel
  const o2 = ctx.monoOffer_(st, 0, { kind: 'trade', to: 1, give: [3], get: [], cash: -200 });
  ctx.monoAnswer_(st, 1, o2.id, false); assert.strictEqual(st.owner[3], 0, 'declined: nothing changes');
  const o3 = ctx.monoOffer_(st, 0, { kind: 'trade', to: 2, give: [], get: [8], cash: 150 });
  assert.throws(() => ctx.monoAnswer_(st, 2, o3.id, 'cancel'), /Only the player/);
  ctx.monoAnswer_(st, 0, o3.id, 'cancel'); assert.strictEqual(st.offers.length, 0);
  // not with buildings on the colour, and not someone else's place
  st.owner[37] = 0; st.owner[39] = 0; st.houses[37] = 1;
  assert.throws(() => ctx.monoOffer_(st, 0, { kind: 'trade', to: 1, give: [39], get: [] }), /buildings/);
  assert.throws(() => ctx.monoOffer_(st, 0, { kind: 'trade', to: 1, give: [8], get: [] }), /cannot change hands/);
  assert.throws(() => ctx.monoOffer_(st, 0, { kind: 'trade', to: 0, give: [3], get: [] }), /another player/);
  // an offer that became impossible cannot be accepted
  const o4 = ctx.monoOffer_(st, 0, { kind: 'trade', to: 1, give: [3], get: [], cash: 1000 });
  st.cash[0] = 10; assert.throws(() => ctx.monoAnswer_(st, 1, o4.id, true), /no longer has/);
  // robots: say yes to a good deal, no to a bad one, never hand over the last place of your colour cheaply
  const r = ctx.monoInit_(2, 'CLASSIC', 1500); r.owner[1] = 1; r.owner[3] = 0; r.owner[39] = 0;
  assert.strictEqual(ctx.monoBotAnswer_(r, ctx.monoOffer_(r, 0, { kind: 'trade', to: 1, give: [39], get: [1], cash: 0 })), true, 'a 400 place for a 60 one');
  assert.strictEqual(r.owner[1], 0);
  const r2 = ctx.monoInit_(2, 'CLASSIC', 1500); r2.owner[1] = 1; r2.owner[3] = 0;
  assert.strictEqual(ctx.monoBotAnswer_(r2, ctx.monoOffer_(r2, 0, { kind: 'trade', to: 1, give: [], get: [1], cash: 70 })), false, 'it would complete my colour');
}

// ---------- borga ----------
{
  const st = ctx.monoInit_(3, 'CLASSIC', 1500);
  st.owner[39] = 0; st.dice = [3, 4];
  const o = ctx.monoOffer_(st, 0, { kind: 'borga', to: 1, idx: 39, adv: 100, rounds: 3 });
  ctx.monoAnswer_(st, 1, o.id, true);
  assert.deepStrictEqual([st.cash[0], st.cash[1]], [1600, 1400], 'the tenant pays the advance');
  assert.strictEqual(st.lease[39].to, 1);
  // someone else lands: 50 rent split 25 / 25
  st.pos[2] = 39; ctx.monoLand_(st, 2, false);
  assert.deepStrictEqual([st.cash[0], st.cash[1], st.cash[2]], [1625, 1425, 1450], 'rent shared half and half');
  // the tenant lands: pays only the owner's half
  st.pos[1] = 39; ctx.monoLand_(st, 1, false); assert.deepStrictEqual([st.cash[0], st.cash[1]], [1650, 1400]);
  assert.throws(() => ctx.monoMortgage_(Object.assign(st, { turn: 0 }), 0, 39, false), /borga/);
  assert.throws(() => ctx.monoOffer_(st, 0, { kind: 'trade', to: 2, give: [39], get: [] }), /borga/, 'not tradable while on borga');
  // it ends after its rounds
  st.round = 2; st.turn = 2; ctx.monoNextTurn_(st); assert.strictEqual(st.round, 3); assert(st.lease[39], 'still on borga in round 3');
  st.turn = 2; ctx.monoNextTurn_(st); assert.strictEqual(st.round, 4); assert(!st.lease[39], 'over after round 3');
  // robot tenant: takes a fair borga, not a greedy one
  const r = ctx.monoInit_(2, 'CLASSIC', 1500); r.owner[39] = 0;
  assert.strictEqual(ctx.monoBotAnswer_(r, ctx.monoOffer_(r, 0, { kind: 'borga', to: 1, idx: 39, adv: 5, rounds: 10 })), true);
  const r2 = ctx.monoInit_(2, 'CLASSIC', 1500); r2.owner[39] = 0;
  assert.strictEqual(ctx.monoBotAnswer_(r2, ctx.monoOffer_(r2, 0, { kind: 'borga', to: 1, idx: 39, adv: 900, rounds: 3 })), false);
  // the tenant goes bankrupt: the borga ends
  const b = ctx.monoInit_(2, 'CLASSIC', 1500); b.owner[39] = 0; b.lease[39] = { to: 1, from: 0, until: 9, adv: 0 };
  ctx.monoPay_(b, 1, 0, 99999, 'rent'); assert(!b.lease[39]);
}

// ---------- Tea Break jackpot and the Jail card ----------
{
  const st = ctx.monoInit_(2, 'CLASSIC', 1500);
  st.pos[0] = 4; ctx.monoLand_(st, 0, false); assert.strictEqual(st.pot, 200, 'tax goes to the jackpot');
  st.pos[1] = 20; ctx.monoLand_(st, 1, false); assert.strictEqual(st.cash[1], 1700); assert.strictEqual(st.pot, 0, 'Tea Break collects it');
  st.jail[0] = true; st.turn = 0; st.phase = 'roll'; st.jfree[0] = 1;
  ctx.monoJailCard_(st, 0); assert(!st.jail[0]); assert.strictEqual(st.jfree[0], 0);
  assert.throws(() => ctx.monoJailCard_(st, 0), /not in Jail/);
}

// ---------- the deal API: any time, no revision; robots answer at once ----------
{
  const r = api.createRoom('a@x.com', { type: 'mono', mode: 'CLASSIC', playerCount: 2, slots: [{ bot: true }] });
  let g = ctx.must_(r.id); const st = g.state; st.owner[1] = 1; st.owner[39] = 0; ctx.saveGame_(g);
  let res = api.monoDeal('a@x.com', r.id, 'loan', 300); assert(res.ok); assert.strictEqual(ctx.must_(r.id).state.loan[0], 300);
  res = api.monoDeal('a@x.com', r.id, 'offer', JSON.stringify({ kind: 'trade', to: 1, give: [39], get: [1], cash: 0 }));
  assert.strictEqual(res.note, 'accepted'); assert.strictEqual(ctx.must_(r.id).state.owner[1], 0);
  res = api.monoDeal('a@x.com', r.id, 'repay', 300); assert.strictEqual(ctx.must_(r.id).state.loan[0], 0);
  assert.throws(() => api.monoDeal('b@x.com', r.id, 'loan', 100), /only watching/);
  // an old running match without the new fields still works
  g = ctx.must_(r.id); delete g.state.loan; delete g.state.offers; delete g.state.lease; delete g.state.jfree; delete g.state.pot; ctx.saveGame_(g);
  res = api.monoDeal('a@x.com', r.id, 'loan', 100); assert(res.ok);
}

// ---------- robot games still end ----------
{
  let done = 0;
  for (let n = 0; n < 20; n++) {
    const st = ctx.monoInit_(2 + (n % 3), n % 2 ? 'QUICK' : 'CLASSIC', [1500, 3000, 5000, 10000][n % 4]); let guard = 0;
    while (st.phase !== 'over' && guard++ < 40000) ctx.monoBotAct_(st, st.turn);
    assert.strictEqual(st.phase, 'over', 'game ' + n); done++;
    st.cash.forEach(c => assert(c >= 0, 'no negative cash'));
  }
  console.log('robot games with loans:', done);
}
console.log('MONOPOLY DEALS PASS');
// money in words: 1 = ৳1 lakh
assert.strictEqual(ctx.monoTk_(50), '৳50 lakh'); assert.strictEqual(ctx.monoTk_(10000), '৳100 crore'); assert.strictEqual(ctx.monoTk_(150), '৳1.5 crore'); assert.strictEqual(ctx.monoTk_(4016), '৳40.16 crore');
console.log('MONEY WORDS PASS');
