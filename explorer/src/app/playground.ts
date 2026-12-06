// The playground's model: a small, runnable version of why the owner's work adds and a copier's
// multiplies. Pure functions; src/app/pages/playground.ts draws them and test/playground.test.ts checks them.
//
// A 32-bit mixing hash stands in for the signature hash, key recovery and SHA-256. A puzzle passes
// when the first `bits` bits of a key's hash spell the start of DER's 0x30 (0011 0000), so one try
// passes 1 time in 2^bits; the real puzzle is about 1 in 2^45.4.

export interface PlayConfig {
  /** commitments in the table */
  n: number;
  /** entries opened in Round 1 and in Round 2 (8 and 9 for real) */
  t: number[];
  /** leading bits a puzzle checks: 1 try in 2^bits passes */
  bits: number;
  /** menu width: keys the owner gets per try (a copier saw one) */
  menu: number;
  /** rounds after the pin: 1 or 2 */
  rounds: number;
}

export interface Tx { to: string; lock: number }
export interface Key { m: number; P: number; d: number; ok: boolean }
export interface StageTry { z: number; keys: Key[]; ok: boolean; m: number | null; del: number[] }

export interface Owner {
  c: PlayConfig;
  seed: number;
  tx: Tx;
  /** 0 pin, 1 and 2 rounds, DONE once every puzzle passed */
  stage: number;
  /** the entries opened in each round */
  S: number[][];
  /** the menu entry used at each stage */
  M: number[];
  /** a shuffled order of this round's choices, for trying on the owner's behalf */
  queue: number[][];
  /** the choices of entries already tried this round, as keys */
  tried: Set<string>;
  tries: number[];
  total: number;
  last: (StageTry | null)[];
  /** the choice tried last, while a round is searching */
  sel: number[] | null;
  restarts: number;
  restarted: boolean;
  rng: () => number;
}

export interface Copier { tries: number; last: { tx: Tx; rs: StageTry[] } | null; ok: boolean; passed: number[] }

export const DONE = 9;
export const TARGET = '00110000';

export function h32(s: string): number {
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i++) { h = Math.imul(h ^ s.charCodeAt(i), 3432918353); h = h << 13 | h >>> 19; }
  h = Math.imul(h ^ h >>> 16, 2246822507);
  h = Math.imul(h ^ h >>> 13, 3266489909);
  return (h ^ h >>> 16) >>> 0;
}
export const hex = (x: number, n = 8): string => (x >>> 0).toString(16).padStart(8, '0').slice(0, n);
export const bits8 = (x: number): string => (x >>> 24).toString(2).padStart(8, '0');
export const passes = (d: number, bits: number): boolean => bits8(d).slice(0, bits) === TARGET.slice(0, bits);

export function seeded(seed: number): () => number {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
function combos(arr: number[], t: number): number[][] {
  const out: number[][] = [], cur: number[] = [];
  const rec = (s: number): void => {
    if (cur.length === t) { out.push(cur.slice()); return; }
    for (let i = s; i < arr.length; i++) { cur.push(arr[i]); rec(i + 1); cur.pop(); }
  };
  rec(0);
  return out;
}
function shuffle<T>(a: T[], r: () => number): T[] {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
export const choose = (n: number, k: number): number => { let x = 1; for (let i = 0; i < k; i++) x = x * (n - i) / (i + 1); return Math.round(x); };

/** Entry j's secret, and its commitment in the locking script: the hash a reveal must match. */
export const secret = (seed: number, j: number): number => h32(`x|${seed}|${j}`);
export const commit = (seed: number, j: number): number => h32(`H|${secret(seed, j)}`);

/** The digest: the transaction, hashed with a copy of the script from which the check deleted the
 *  dummy signatures of this stage's chosen entries (FindAndDelete). Every check starts from a fresh
 *  copy, so a round deletes only its own entries' dummies: 8 in Round 1 and 9 in Round 2 for real. */
export function digest(tx: Tx, del: number[]): number {
  return h32(`z|${tx.to}|${tx.lock}|${del.slice().sort((a, b) => a - b).join(',')}`);
}

/** One stage: the digest fixes one key per menu entry tried; each key's hash must pass. */
export function tryStage(seed: number, tx: Tx, k: number, del: number[], menu: number[], bits: number): StageTry {
  const z = digest(tx, del);
  const keys = menu.map(m => { const P = h32(`P|${seed}|${k}|${m}|${z}`); const d = h32(`S|${P}`); return { m, P, d, ok: passes(d, bits) }; });
  const win = keys.find(x => x.ok);
  return { z, keys, ok: !!win, m: win ? win.m : null, del: del.slice() };
}

export function newOwner(c: PlayConfig, seed: number): Owner {
  return { c, seed, tx: { to: 'Alice', lock: 0 }, stage: 0, S: [], M: [], queue: [], tried: new Set(), tries: [0, 0, 0], total: 0,
    last: [null, null, null], sel: null, restarts: 0, restarted: false, rng: seeded(seed * 31 + 7) };
}
export const isDone = (o: Owner): boolean => o.stage === DONE;

const key = (pick: number[]): string => pick.slice().sort((a, b) => a - b).join(',');

/** Entries the owner may still choose this round: not opened in an earlier round. */
export const choosable = (o: Owner): number[] => range(o.c.n).filter(j => !(o.stage === 2 && o.S[0].includes(j)));
/** Choices of entries this round: all, and still untried. */
export function choicesLeft(o: Owner): { all: number; left: number } {
  const all = choose(choosable(o).length, o.c.t[o.stage - 1]);
  return { all, left: all - o.tried.size };
}
export const wasTried = (o: Owner, pick: number[]): boolean => o.tried.has(key(pick));

function enterRound(o: Owner, k: number): void {
  o.stage = k; o.tried = new Set(); o.sel = null;
  o.queue = shuffle(combos(choosable(o), o.c.t[k - 1]), o.rng);
}

/** The pin's dial: the next nLockTime. */
export function pinTry(o: Owner): StageTry {
  if (o.stage !== 0) throw new Error('not pinning');
  o.tx = { to: 'Alice', lock: o.tx.lock + 1 };
  const r = tryStage(o.seed, o.tx, 0, [], range(o.c.menu), o.c.bits);
  o.tries[0]++; o.total++; o.last = [r, null, null]; o.sel = null;
  if (r.ok) { o.M[0] = r.m!; enterRound(o, 1); }
  return r;
}

/** A round's dial: which entries to reveal. Deleting their dummy signatures changes the digest. */
export function roundTry(o: Owner, pick: number[]): StageTry {
  const k = o.stage;
  if (k !== 1 && k !== 2) throw new Error('not in a round');
  if (pick.length !== o.c.t[k - 1] || new Set(pick).size !== pick.length || pick.some(j => !choosable(o).includes(j))) throw new Error('not a choice');
  const r = tryStage(o.seed, o.tx, k, pick, range(o.c.menu), o.c.bits);
  o.tried.add(key(pick)); o.sel = pick.slice();
  o.tries[k]++; o.total++; o.last[k] = r;
  if (r.ok) {
    o.S[k - 1] = pick.slice(); o.M[k] = r.m!; o.sel = null;
    if (k === o.c.rounds) o.stage = DONE; else enterRound(o, 2);
  }
  return r;
}

/** No choice passes this round: pin a new transaction and start again. */
export function repin(o: Owner): void {
  o.restarted = true; o.restarts++; o.stage = 0; o.S = []; o.M = []; o.tried = new Set();
  o.last = [o.last[0], null, null]; o.sel = null;
}

/** One try on the owner's behalf: the next nLockTime, or an untried choice of entries. */
export function ownerStep(o: Owner): void {
  o.restarted = false;
  if (isDone(o)) return;
  if (o.stage === 0) { pinTry(o); return; }
  let pick: number[] | undefined;
  while ((pick = o.queue.pop()) && wasTried(o, pick));
  if (!pick) { repin(o); return; }
  roundTry(o, pick);
}

/** The entries the owner's spending transaction revealed. */
export const revealed = (o: Owner): number[] => o.S.slice(0, o.c.rounds).flat();

export const newCopier = (): Copier => ({ tries: 0, last: null, ok: false, passed: [0, 0, 0] });

/** The copier's choices, fixed by what the owner revealed: the entries whose dummies each stage deletes. */
export function copierCuts(o: Owner): number[][] {
  return Array.from({ length: o.c.rounds + 1 }, (_, k) => (k === 0 ? [] : o.S[k - 1].slice()));
}

/** One try by a copier: same entries, same menu entry, its own transaction. All stages must pass. */
export function copierStep(a: Copier, o: Owner): void {
  a.tries++;
  const tx = { to: 'Mallory', lock: a.tries };
  const rs = copierCuts(o).map((del, k) => tryStage(o.seed, tx, k, del, [o.M[k]], o.c.bits));
  a.last = { tx, rs };
  for (let k = 0; k < rs.length && rs[k].ok; k++) a.passed[k]++;
  if (rs.every(r => r.ok)) a.ok = true;
}

/** Average tries: the owner's by a seeded simulation (re-pins included), a copier's exactly. */
export function odds(c: PlayConfig, window: number): { owner: number; copier: number; win: number } {
  const p = 2 ** -c.bits, pK = 1 - (1 - p) ** c.menu, rnd = seeded(99), R = 3000;
  const N = [0, choose(c.n, c.t[0]), choose(c.n - c.t[0], c.t[1])];
  let tot = 0;
  for (let s = 0; s < R; s++) {
    let tries = 0;
    for (;;) {
      do { tries++; } while (rnd() >= pK);
      let ok = true;
      for (let k = 1; k <= c.rounds && ok; k++) {
        let hit = false;
        for (let i = 0; i < N[k]; i++) { tries++; if (rnd() < pK) { hit = true; break; } }
        ok = hit;
      }
      if (ok) break;
    }
    tot += tries;
  }
  const all = p ** (c.rounds + 1);
  return { owner: tot / R, copier: 1 / all, win: 1 - (1 - all) ** window };
}

/** A whole run, worked out in advance so a walkthrough can play it back stage by stage. */
export interface Script {
  o: Owner;
  /** the owner's tries at the pin, in order */
  pin: StageTry[];
  /** the owner's tries in each round: the entries chosen and the result */
  rounds: { pick: number[]; r: StageTry }[][];
  /** the copier's tries, until one passes every puzzle or the window closes */
  copier: { tx: Tx; rs: StageTry[] }[];
  stolen: boolean;
}

/** Plays the owner to the end (a run that has to re-pin is skipped for the next seed), then the copier. */
export function playScript(c: PlayConfig, seed: number, window: number): Script {
  for (let s = seed; ; s++) {
    const o = newOwner(c, s), pin: StageTry[] = [], rounds: Script['rounds'] = [[], []];
    let ok = true;
    while (!isDone(o)) {
      const k = o.stage;
      ownerStep(o);
      if (o.restarted) { ok = false; break; }
      if (k === 0) pin.push(o.last[0]!);
      else rounds[k - 1].push({ pick: (o.sel ?? o.S[k - 1]).slice(), r: o.last[k]! });
    }
    if (!ok) continue;
    const a = newCopier(), copier: Script['copier'] = [];
    while (a.tries < window && !a.ok) { copierStep(a, o); copier.push(a.last!); }
    return { o, pin, rounds: rounds.slice(0, c.rounds), copier, stolen: a.ok };
  }
}
