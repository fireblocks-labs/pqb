// PQB Toy Playground: the model behind /playground, and its route and social card.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { choicesLeft, choosable, copierCuts, copierStep, isDone, newCopier, newOwner, odds, ownerStep, passes, pinTry, repin, revealed, roundTry, tryStage, wasTried } from '../src/app/playground.ts';
import type { PlayConfig } from '../src/app/playground.ts';

const C: PlayConfig = { n: 12, t: [2, 3], bits: 4, menu: 1, rounds: 2 };

function solve(c: PlayConfig, seed: number) {
  const o = newOwner(c, seed);
  for (let i = 0; i < 1e5 && !isDone(o); i++) ownerStep(o);
  return o;
}

test('a puzzle passes when the leading bits spell the start of 0x30', () => {
  assert.ok(passes(0x30000000, 8));
  assert.ok(passes(0x3fffffff, 4));
  assert.ok(!passes(0x40000000, 2));
});

test('the owner always finishes, revealing t entries per round, none twice', () => {
  for (const c of [C, { ...C, rounds: 1 }, { ...C, bits: 5, n: 10 }, { ...C, menu: 4 }, { ...C, bits: 6, n: 16 }, { ...C, n: 24 }, { ...C, bits: 8, n: 24 }, { ...C, bits: 8, n: 16 }, { ...C, bits: 8, n: 32, menu: 4 }]) {
    for (let seed = 1; seed <= 40; seed++) {
      const o = solve(c, seed);
      assert.ok(isDone(o), `seed ${seed} finished`);
      const open = revealed(o);
      assert.equal(open.length, c.t.slice(0, c.rounds).reduce((a, b) => a + b, 0));
      assert.equal(new Set(open).size, open.length);
      // the stages it settled on really pass, from its own transaction
      for (let k = 0; k <= c.rounds; k++) assert.ok(tryStage(o.seed, o.tx, k, k ? o.S[k - 1] : [], [o.M[k]], c.bits).ok);
    }
  }
});

test('a copier must pass every stage with one transaction, so it passes stage by stage less often', () => {
  const o = solve(C, 7);
  const a = newCopier();
  for (let i = 0; i < 4000 && !a.ok; i++) copierStep(a, o);
  const [p0, p1, p2] = a.passed;
  assert.ok(p0 >= p1 && p1 >= p2, 'each stage only counts when the ones before it passed');
  assert.ok(a.last!.tx.to === 'Mallory');
  if (a.ok) assert.ok(a.last!.rs.every(r => r.ok));
});

test('by hand: one dial per puzzle, in turn, and the rules a player can trip over', () => {
  const o = newOwner(C, 3);
  assert.throws(() => roundTry(o, [0, 1]), /not in a round/);
  while (o.stage === 0) pinTry(o);
  assert.equal(o.stage, 1);
  assert.equal(choicesLeft(o).all, 66);
  assert.throws(() => roundTry(o, [0]), /not a choice/);
  assert.throws(() => roundTry(o, [4, 4]), /not a choice/);
  for (let i = 0; o.stage === 1; i++) {
    const r = roundTry(o, [i % 12, (i + 1 + Math.floor(i / 12)) % 12].sort((a, b) => a - b));
    assert.ok(wasTried(o, r.del) || o.stage === 2);
  }
  // round 2 cannot reuse round 1's entries
  assert.equal(choosable(o).length, 10);
  assert.throws(() => roundTry(o, [choosable(o)[0], choosable(o)[1]]), /not a choice/, 'round 2 opens three');
  assert.throws(() => roundTry(o, [o.S[0][0], choosable(o)[0], choosable(o)[1]]), /not a choice/);
  assert.equal(choicesLeft(o).all, 120);
  repin(o);
  assert.equal(o.stage, 0);
  assert.deepEqual(o.S, []);
});

test('each stage deletes only its own entries’ dummies, from a fresh copy: [0, 2, 3] like the real [0, 8, 9]', () => {
  const o = solve(C, 11);
  assert.deepEqual(copierCuts(o), [[], o.S[0], o.S[1]]);
  assert.deepEqual(o.last.map(r => r!.del.length), [0, 2, 3]);
});

test('odds: the owner adds, a copier multiplies', () => {
  const od = odds(C, 200);
  assert.equal(od.copier, 16 ** 3);
  assert.ok(od.owner > 30 && od.owner < 80, `owner about 16 × 3, got ${od.owner}`);
  assert.ok(Math.abs(od.win - (1 - (1 - 1 / 4096) ** 200)) < 1e-12);
  assert.ok(odds({ ...C, bits: 5 }, 200).win < od.win);
  assert.ok(odds({ ...C, menu: 4 }, 200).owner < od.owner, 'a wider menu helps only the owner');
});

test('/playground routes to the playground page and has its own social card', async () => {
  const { route, parseRoute } = await import('../src/app/state.ts');
  assert.deepEqual(parseRoute('/playground'), { net: 'mainnet', page: 'playground', arg: '' });
  assert.equal(route('mainnet', 'playground'), '/playground');
  const { card } = await import('../worker/preview.ts');
  assert.match(card('/playground').title, /^PQB Toy Playground · /);
  assert.equal(card('/playground').image, 'learn');
});

test('a script plays the owner to the end, then the copier until it wins or time runs out', async () => {
  const { playScript } = await import('../src/app/playground.ts');
  for (let seed = 1; seed <= 30; seed++) {
    const s = playScript(C, seed, 200);
    assert.ok(isDone(s.o));
    assert.ok(s.pin.at(-1)!.ok && s.pin.slice(0, -1).every(r => !r.ok));
    for (const [k, tries] of s.rounds.entries()) {
      assert.ok(tries.at(-1)!.r.ok && tries.slice(0, -1).every(t => !t.r.ok));
      assert.deepEqual(tries.at(-1)!.pick, s.o.S[k]);
    }
    assert.equal(s.stolen, s.copier.length < 200 || s.copier.at(-1)!.rs.every(r => r.ok));
  }
});
