// Pair kick rules: a pair never kicks a single; a single on a pair's square is safe; no scope -> no kick.
const {make}=require('./harness');const assert=require('assert');const {ctx,api}=make();ctx.CONFIG=api.CONFIG;
const C=ctx.CONFIG, rel=(c,g)=>((g-C.START[c])%52+52)%52;
const mk=()=>{const s=ctx.ludoInit_(['red','yellow'],'CLASSIC');s.turn='red';s.rolled=true;return s};
// 1. a red pair lands on a yellow single: the single is NOT kicked
let s=mk(); s.coins.red=[2,2,-1,-1]; s.pairs=[['red:0','red:1']]; s.coins.yellow=[rel('yellow',5),-1,-1,-1]; s.pending=[6];
let r=ctx.moveCore_(s,'red',0,0); assert.strictEqual(r.captured.length,0,'pair cannot kick a single'); assert.strictEqual(s.coins.yellow[0],rel('yellow',5)); assert.strictEqual(s.bonus,0);
// 2. a red pair lands on a yellow pair with a yellow single on it: only the pair goes home
s=mk(); s.coins.red=[2,2,-1,-1]; s.pairs=[['red:0','red:1'],['yellow:0','yellow:1']]; const y5=rel('yellow',5); s.coins.yellow=[y5,y5,y5,-1]; s.pending=[6];
r=ctx.moveCore_(s,'red',0,0); assert.strictEqual(r.captured.length,2,'only the pair is kicked'); assert.deepStrictEqual(Array.from(s.coins.yellow),[-1,-1,y5,-1]);
// 3. a green single sits on a yellow pair; a red single lands there: nothing is kicked
s=ctx.ludoInit_(['red','green','yellow','blue'],'CLASSIC'); s.turn='red'; s.rolled=true;
s.coins.yellow=[y5,y5,-1,-1]; s.pairs=[['yellow:0','yellow:1']]; s.coins.green=[rel('green',5),-1,-1,-1]; s.coins.red=[2,-1,-1,-1]; s.pending=[3];
r=ctx.moveCore_(s,'red',0,0); assert.strictEqual(r.captured.length,0,'single on a pair is safe'); assert.strictEqual(s.coins.green[0],rel('green',5)); assert(!r.noKick);
// 4. same for a single sitting on the kicker's own pair
s=mk(); s.coins.red=[5,5,2,-1]; s.pairs=[['red:0','red:1']]; s.coins.yellow=[y5,-1,-1,-1]; s.pending=[3];
r=ctx.moveCore_(s,'red',2,0); assert.strictEqual(r.captured.length,0,'single on own pair is safe'); assert.strictEqual(s.coins.yellow[0],y5);
// 5. a plain single still kicks a single
s=mk(); s.coins.red=[2,-1,-1,-1]; s.coins.yellow=[y5,-1,-1,-1]; s.pending=[3];
r=ctx.moveCore_(s,'red',0,0); assert.strictEqual(r.captured.length,1); assert(r.extraTurn && s.turn==='red','bonus roll');
// 6. no scope for the bonus roll: the kick is cancelled
s=mk(); s.coins.red=[2,56,56,56]; s.coins.yellow=[y5,-1,-1,-1]; s.pending=[3];
r=ctx.moveCore_(s,'red',0,0); assert.strictEqual(r.captured.length,0); assert(r.noKick); assert.strictEqual(s.coins.yellow[0],y5); assert.strictEqual(s.bonus,0);
// pair kicking a pair with no other token left: cancelled too
s=mk(); s.coins.red=[2,2,56,56]; s.pairs=[['red:0','red:1'],['yellow:0','yellow:1']]; s.coins.yellow=[y5,y5,-1,-1]; s.pending=[6];
r=ctx.moveCore_(s,'red',0,0); assert.strictEqual(r.captured.length,0); assert(r.noKick); assert.strictEqual(s.coins.yellow[0],y5);
console.log('pair kick rules ok');
