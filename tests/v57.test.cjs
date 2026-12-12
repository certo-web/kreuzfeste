// v115: every lord builds his own castle (shape, size, towers), essentials always placed, strength level sharpens each character
const { load } = require('./harness.cjs');
let pass = 0, fail = 0;
const t = (name, f) => { let r; try { r = f(); } catch (e) { r = 'throws ' + e.stack.split('\n').slice(0, 2).join(' '); } if (r === true) { pass++; console.log('  ok  ', name); } else { fail++; console.log('  FAIL', name, '→', r); } };
console.log('v57 tests');
const LK = ['kadar', 'malik', 'tarik', 'zahra', 'tilo', 'ragna', 'farid', 'nahla', 'samira', 'bero', 'alwin', 'jorin', 'vesta', 'sorin', 'hilde', 'enno'];
const sig = {}, bad = [];
for (const lk of LK) {
  const ctx = load(), g = n => ctx.__get(n), CFG = g('CFG');
  CFG.slots = [{ slot: 0, k: 'human', p: 0, team: 1, col: 0 }, { slot: 1, k: 'ai', lk, team: 2, col: 4 }];
  ctx.newGame([{ name: 'T' }]);
  const G = g('G'), tm = G.teams.find(a => a && a.ai), kc = { x: tm.keep.x + 2, y: tm.keep.y + 2 };
  const s = tm.layout.map(([ty, x, y]) => ty[0] + (x - kc.x) + ',' + (y - kc.y)).sort().join(' ');
  sig[lk] = s;
  for (const e of ['granary', 'stockpile', 'barracks', 'armory']) if (!G.buildings.some(b => b.team === tm.id && b.type === e)) bad.push(lk + ':' + e);
  if (!(tm.castR >= 10)) bad.push(lk + ':castR');
  if (!tm.layout.some(e => e[0] === 'gate' || e[0] === 'biggate')) bad.push(lk + ':gate');
}
t('every lord has granary, stockpile, barracks, armory and a gate', () => bad.length === 0 || bad.join(' '));
t('all 16 castle plans are different', () => new Set(Object.values(sig)).size === 16 || new Set(Object.values(sig)).size);
{ const ctx = load(), g = n => ctx.__get(n), CFG = g('CFG'), PS = g('PS');
  CFG.aiSmart = 1; const a1 = PS({ lk: 'bero' }), t1 = PS({ lk: 'tilo' }); CFG.aiSmart = 5; const a5 = PS({ lk: 'bero' }), t5 = PS({ lk: 'tilo' });
  t('level 5 makes waves bigger than level 1', () => a5.att.size > a1.att.size * 1.3 || [a1.att.size, a5.att.size]);
  t('level 5 brings the first attack earlier', () => t5.att.first < t1.att.first || [t1.att.first, t5.att.first]);
  t('a siege lord gets more engines on level 5', () => a5.siege.catapult[1] > a1.siege.catapult[1] || [a1.siege.catapult, a5.siege.catapult]);
  CFG.aiSmart = 3; CFG.gold = 20000; const z = PS({ lk: 'zahra' }), n = PS({ lk: 'nahla' }); CFG.gold = 2000; const z0 = PS({ lk: 'zahra' }), n0 = PS({ lk: 'nahla' });
  t('a rich start: the castle lady keeps more guards', () => z.def.base > z0.def.base || [z0.def.base, z.def.base]);
  t('a rich start: the early raider strikes sooner', () => n.att.first < n0.att.first || [n0.att.first, n.att.first]);
  t('the base personalities stay untouched', () => g('PERSONA').bero.att.size === a1.att.size / (1 - 2 * (.06 + .03 * 4)) || 'mutated'); }
{ const ctx = load(), g = n => ctx.__get(n), CFG = g('CFG');
  CFG.map = 'custom'; const N = 64; const T = new Array(N * N).fill(0);
  CFG.custom = { n: N, T: ctx.rleEnc ? ctx.rleEnc(T) : null, mts: [30, 30] };
  t('a massif blocks its whole rounded 5×5 footprint', () => { const out = []; g('massifFoot')(30, 30, (k, x, y) => out.push([x, y])); return out.length === 21 || out.length; }); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
