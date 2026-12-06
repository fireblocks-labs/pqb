// PQB Toy Playground: a PQB spend in five short steps, with puzzles shrunk so they solve in seconds,
// then a sixth where you change the settings and run spends yourself, or play them by hand. Each guided step plays its
// part of one run on its own: the owner solving the pin, round 1 and round 2 one after another, then
// an attacker trying to solve all three at once, then the sums. That run is worked out in advance by
// playScript() in src/app/playground.ts and played back here; Try it yourself runs live.
// "Try the grind" on How it works shows one puzzle at full size.

import type { PageCtx } from '../main.ts';
import { html, mount } from '../html.ts';
import type { Html } from '../html.ts';
import { route } from '../state.ts';
import { icon } from '../fx/icons.ts';
import { SCHEME } from '../../pq/brand.ts';
import { TARGET, bits8, choicesLeft, choose, commit, copierCuts, copierStep, hex, isDone, newCopier, newOwner, odds, ownerStep, pinTry, playScript, repin, revealed, roundTry, secret, wasTried } from '../playground.ts';
import type { Copier, Owner, PlayConfig, Script, StageTry, Tx } from '../playground.ts';

/** Tries an attacker gets before the owner's spending transaction confirms (PQSB's toy uses 100 too). */
const WINDOW = 100;
const STEPS = ['The pin', 'Round 1', 'Round 2', 'The attacker', 'Adds against multiplies', 'Try it yourself'];
const LAB = 5;
const STAGE = ['Pin', 'Round 1', 'Round 2'];
/** Milliseconds per try in each step's playback, and the most a step's playback may take. */
const SPEED = [230, 260, 260, 28, 0, 0];
const MAX_MS = 5000;

const fmt = (x: number): string => Math.round(x).toLocaleString('en-US');
const list = (js: number[]): string => js.map(j => `#${j + 1}`).join(' ');
/** 'both' for two, 'all three' for three. */
const allOf = (n: number): string => (n === 2 ? 'both' : `all ${word(n)}`);
const word = (n: number): string => ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'][n] ?? String(n);

// ── pieces ───────────────────────────────────────────────────────────────────────────────────

function bitsView(d: number, b: number): Html {
  return html`<span class="pg-bits">${[...bits8(d)].map((x, i) => html`<i class="${i < b ? (x === TARGET[i] ? 'hit' : 'miss') : ''}">${x}</i>`)}</span>`;
}
function maskView(b: number): Html {
  return html`<span class="pg-bits">${[...TARGET].slice(0, b).map(x => html`<i class="want">${x}</i>`)}</span>`;
}
const badge = (r: StageTry | null): Html =>
  html`<span class="pg-badge ${!r ? 'wait' : r.ok ? 'ok' : 'no'}">${!r ? 'waiting' : r.ok ? 'passes' : 'fails'}</span>`;
const txView = (tx: Tx, dial: string): Html =>
  html`<span class="pg-tx mono"><span class="pg-coin">₿</span>Pay 1 BTC to ${tx.to} · ${dial} ${tx.lock}</span>`;

const sub = (n: number): string => String(n).split('').map(d => '₀₁₂₃₄₅₆₇₈₉'[+d]).join('');
/** An exponent to one decimal, in superscript: 38.47 → ³⁸·⁵. */
const sup = (x: number): string => (Math.round(x * 10) / 10).toFixed(1).replace(/\.0$/, '').split('').map(d => (d === '.' ? '·' : '⁰¹²³⁴⁵⁶⁷⁸⁹'[+d])).join('');

/** Which entries are open at this try: opened in earlier rounds, and the ones this try reveals. */
interface Opened { seed: number; n: number; r1: number[]; r2: number[]; pick: number[]; t: number }

/** The script copy a signature check hashes: every entry's commitment beside its dummy signature,
 *  with the dummies of this try's entries deleted (FindAndDelete). Each check starts from a fresh
 *  copy, so entries used in an earlier round keep their dummies here. */
function scriptCopy(op: Opened, live = false): Html {
  return html`<div class="pg-script${live ? ' live' : ''}" aria-label="The script copy">${Array.from({ length: op.n }, (_, j) => {
    const cls = op.r1.includes(j) ? 'r1' : op.r2.includes(j) ? 'r2' : op.pick.includes(j) ? 'pick' : '';
    const inner = html`<span class="pg-ent-n">#${j + 1}</span><span class="pg-ent-h mono">${hex(commit(op.seed, j), 4)}</span><span class="pg-ent-s">${cls === 'pick' ? 'deleted' : 'dummy'}</span>`;
    // by hand, each entry the round may open is a button; round 1's are spent
    return live && cls !== 'r1'
      ? html`<button type="button" class="pg-ent ${cls}" data-ent="${j}" aria-pressed="${cls === 'pick'}" aria-label="Entry ${j + 1}">${inner}</button>`
      : html`<span class="pg-ent ${cls}">${inner}</span>`;
  })}</div>
  <div class="pg-legend"><span><i class="h"></i>hash of a secret</span><span><i class="s"></i>dummy signature</span><span><i class="d"></i>deleted by FindAndDelete</span>${op.r1.length ? html`<span><i class="u"></i>used in round 1: its dummy is back in this fresh copy</span>` : ''}</div>`;
}

/** One puzzle, top to bottom: the transaction, the secrets revealed, the script copy they change,
 *  the sighash, the key it fixes, and that key's hash. */
function pipe(tx: Tx, fixed: boolean, op: Opened, r: StageTry | null, b: number, live = false): Html {
  const key = r ? r.keys[0] : null;
  const dash = html`<span class="muted">·</span>`;
  return html`<div class="pg-pipe">
    <div class="pg-row"><span class="pg-k">Transaction</span><span class="pg-v">${txView(tx, 'nLockTime')}${fixed ? html`<span class="muted small">fixed since the pin</span>` : ''}</span></div>
    ${fixed ? html`<div class="pg-row"><span class="pg-k">Reveal</span><span class="pg-v">${op.pick.length ? op.pick.map(j => html`<span class="pg-rev mono">x${sub(j + 1)} ${hex(secret(op.seed, j), 4)}… <span class="pg-arrow">→ hash</span> ${hex(commit(op.seed, j), 4)} <span class="pg-tick">✓ #${j + 1}</span></span>`) : dash}</span></div>
    <div class="pg-via">each revealed secret matches its entry’s hash, so the entry opens and its dummy signature goes to the check, which deletes it from a fresh copy of the script: ${word(op.t)} deleted per try</div>` : ''}
    <div class="pg-row wide"><span class="pg-k">Script copy</span><span class="pg-v">${scriptCopy(op, live)}</span></div>
    <div class="pg-via">sighash: hash the transaction together with this script copy</div>
    <div class="pg-row"><span class="pg-k">Sighash z</span><span class="pg-v mono">${r ? hex(r.z) : dash}${fixed && r ? html`<span class="muted small pg-sans">new, though the transaction is unchanged</span>` : ''}</span></div>
    <div class="pg-via">recover the key a fixed signature implies</div>
    <div class="pg-row"><span class="pg-k">Key P</span><span class="pg-v mono">${key ? hex(key.P) : dash}</span></div>
    <div class="pg-via">SHA-256</div>
    <div class="pg-row pg-out ${!r ? '' : r.ok ? 'ok' : 'no'}"><span class="pg-k">SHA-256(P)</span><span class="pg-v">${key ? bitsView(key.d, b) : dash}${badge(r)}</span></div>
  </div>`;
}

/** A figure the playground scales down, tagged with its real value. */
const real = (x: string): Html => html`<span class="pg-realnote" title="Simplified for the playground">real: ${x}</span>`;

/** The playground's scale against the real scheme, shown on every step; this step's figures lit. */
const SCALE: [string, string, string][] = [
  ['table', '24 entries', '109'], ['r1', 'Round 1 opens 2', '8'], ['r2', 'Round 2 opens 3', '9'],
  ['odds', 'a try passes 1 in 256', '1 in 2⁴⁵·⁴'], ['hash', '32-bit stand-in hashes', 'SHA-256, ECDSA'],
];
const LIT = [['odds', 'hash'], ['table', 'r1'], ['r2'], ['odds'], ['table', 'r1', 'r2', 'odds', 'hash'], ['table', 'r1', 'r2', 'odds', 'hash', 'menu']];
function scaleStrip(step: number, c: PlayConfig): Html {
  const items: [string, string, string][] = SCALE.map(([k, toy, full]) =>
    [k, k === 'odds' ? `a try passes 1 in ${2 ** c.bits}` : k === 'table' ? `${c.n} entries` : toy, full]);
  if (step === LAB) items.push(['menu', `${c.menu} ${c.menu === 1 ? 'key' : 'keys'} per try`, 'up to 192, owner only']);
  return html`<div class="pg-scale"><span class="pg-scale-k">Simplified</span>${items.map(([k, toy, full]) =>
    html`<span class="pg-sc${LIT[step].includes(k) ? ' on' : ''}">${toy}<i>real: ${full}</i></span>`)}</div>`;
}

const dots = (rs: boolean[]): Html => html`<span class="pg-dots" aria-hidden="true">${rs.map(ok => html`<i class="${ok ? 'ok' : ''}"></i>`)}</span>`;

function stageRow(k: number, r: StageTry | null, b: number, cut: number[]): Html {
  return html`<div class="pg-stage ${!r ? 'wait' : r.ok ? 'ok' : 'no'}">
    <span class="pg-st-name">${STAGE[k]}</span>
    <span class="pg-st-del">${cut.length ? `deletes the dummies of ${list(cut)}` : 'deletes no dummies'}</span>
    <span class="pg-st-out">${r ? html`<span class="pg-st-z mono">z ${hex(r.z)}</span>${r.keys.length > 1 ? html`<span class="pg-st-n">best of ${r.keys.length} keys</span>` : ''}${bitsView((r.keys.find(x => x.ok) ?? r.keys[0]).d, b)}` : html`<span class="pg-st-z muted">not tried yet</span>`}</span>
    ${badge(r)}
  </div>`;
}

// ── steps ────────────────────────────────────────────────────────────────────────────────────

interface View { cap: Html; art: Html }

function stepView(net: string, s: Script, k: number, f: number, cfg: PlayConfig): View {
  const o = s.o, b = cfg.bits, p = 2 ** b, [t1, t2] = cfg.t;
  const lock = s.pin.length;
  if (k === 0) {
    const r = s.pin[f - 1] ?? null, done = f === s.pin.length;
    return {
      cap: html`<p>Every spend has to pass three hash puzzles. In each, the <strong>sighash z</strong>, a hash of the transaction together with a copy of its script, fixes a public key, and the SHA-256 of that key must read as a signature. Here only its first ${b} bits must be ${maskView(b)}, so 1 in ${p} ${real('about 1 in 2⁴⁵·⁴')}.</p>
        <p>The first puzzle is the <strong>pin</strong>. The owner’s dial is <strong>nLockTime</strong> ${real('nLockTime and nSequence')}, a field that changes nothing about the payment. Each new value gives a new z, a new key and a new hash, until one passes. From then on the transaction is fixed.</p>`,
      art: html`${pipe({ to: 'Alice', lock: f }, false, { seed: o.seed, n: cfg.n, r1: [], r2: [], pick: [], t: 0 }, r, b)}
        <div class="pg-count">${dots(s.pin.slice(0, f).map(x => x.ok))}<span>${f ? `${f} ${f === 1 ? 'value' : 'values'} of nLockTime tried${done ? ': the pin passes' : ''}` : 'Starting…'}</span></div>`,
    };
  }
  if (k === 1 || k === 2) {
    const tries = s.rounds[k - 1], cur = tries[f - 1] ?? null, done = f === tries.length;
    const t = k === 1 ? t1 : t2, all = choose(cfg.n - (k === 2 ? t1 : 0), t);
    const realAll = k === 1 ? choose(109, 8) : choose(101, 9);
    const op: Opened = { seed: o.seed, n: cfg.n, r1: k === 2 ? o.S[0] : [], r2: [], pick: cur ? cur.pick : [], t };
    const cap = k === 1
      ? html`<p>The transaction is fixed now, so the second puzzle needs another dial. The locking script holds ${cfg.n} entries ${real('109')}: the hash of a secret only the owner knows, beside a dummy signature.</p>
        <p>The owner <strong>reveals ${word(t)} secrets</strong> ${real('8')}. Each matches its entry’s hash, so the entry opens and hands its dummy signature to the signature check. The check <strong>deletes those dummies from its copy of the script</strong> (FindAndDelete), then hashes that copy into the sighash.</p>
        <p>So the choice of entries changes z while the transaction stays the same. There are ${all} choices ${real(`about 2${sup(Math.log2(realAll))}`)}, and the owner tries them until one passes.</p>`
      : html`<p>The third puzzle works the same way. The owner reveals ${word(t)} more secrets ${real('9')}, from the entries round 1 did not use, so there are ${all} choices ${real(`about 2${sup(Math.log2(realAll))}`)}. This check starts again from a fresh copy of the script, so it deletes <strong>only these ${word(t)} dummies</strong>: round 1’s stay in. A new choice still means a new sighash.</p>
        <p class="pg-aside">For real, Round 2 opens an entry with SHA-256 of its secret rather than the secret itself: the same table, one hash deeper. The toy playground shows the secret in both rounds.</p>
        <p>All three puzzles now pass, solved one after another, so the owner broadcasts its spending transaction. The broadcast shows everyone the ${word(t1 + t2)} secrets it revealed ${real('17')}.</p>`;
    return {
      cap,
      art: html`${pipe({ to: 'Alice', lock }, true, op, cur?.r ?? null, b)}
        <div class="pg-count">${dots(tries.slice(0, f).map(x => x.r.ok))}<span>${f ? `${f} of ${all} choices tried${done ? `: round ${k} passes` : ''}` : 'Starting…'}</span></div>
        ${k === 2 && done ? html`<div class="pg-broadcast">${icon.arrow()} Broadcast. Now public: ${revealed(o).map(j => html`<span class="pg-chip open mono">#${j + 1}</span>`)}</div>` : ''}`,
    };
  }
  if (k === 3) {
    const cur = s.copier[f - 1] ?? null, n = cfg.rounds + 1;
    const seen = s.copier.slice(0, f);
    const tally = Array.from({ length: n }, (_, j) => seen.filter(c => c.rs.slice(0, j + 1).every(r => r.ok)).length);
    const cuts = [[], o.S[0], o.S[1]];
    const over = f === s.copier.length;
    return {
      cap: html`<p>An <strong>attacker</strong> sees the broadcast, copies those ${word(t1 + t2)} secrets and tries to pay the coin to itself instead. (How it works calls it a copier.) It knows no other secrets, so each round must open <strong>the same entries</strong> and delete the same dummies. Those choices are frozen, and so is every script copy.</p>
        <p>Its one dial is its own transaction, and each change redraws <strong>all three puzzles at once</strong>. They must pass together, before the owner’s transaction confirms: here, within ${WINDOW} tries ${real('until a block confirms it')}.</p>`,
      art: html`<div class="pg-row pg-row-solo"><span class="pg-k">Transaction</span><span class="pg-v">${txView({ to: 'Mallory', lock: f }, 'tweak')}</span></div>
        <div class="pg-stages">${[0, 1, 2].slice(0, n).map(j => stageRow(j, cur ? cur.rs[j] : null, b, cuts[j]))}</div>
        <div class="pg-tally">${tally.map((x, j) => html`<span><b>${x}</b> ${j === 0 ? 'passed the pin' : j === n - 1 ? `passed ${allOf(n)}` : 'passed the pin and round 1'} <i class="muted">· about 1 in ${fmt(p ** (j + 1))}</i></span>`)}</div>
        <div class="pg-clock"><div class="pg-rail"><i style="width:${(f / WINDOW) * 100}%"></i></div><span class="muted small">${!over ? `${f} of ${WINDOW} tries` : s.stolen ? `All ${word(n)} passed together on try ${f}: the attacker got in first.` : `${WINDOW} tries and they never passed together. The owner’s transaction confirmed.`}</span></div>`,
    };
  }
  const own = s.pin.length + s.rounds.reduce((x, r) => x + r.length, 0);
  const copier = p ** (cfg.rounds + 1);
  return {
    cap: html`<p>The owner solved the puzzles <strong>one after another</strong>, so its tries add: about ${p} + ${p} + ${p}. An attacker has to solve them <strong>all at once</strong>, so its odds multiply: ${p} × ${p} × ${p} = ${fmt(copier)}.</p>
      <p>At full size the gap is about 2⁴⁷ tries for the owner, GPU-hours, against 2¹²⁸ for an attacker, or 2⁶⁴ on a quantum computer. <a href="${route(net, 'learn')}">How it works</a> explains the real scheme.</p>`,
    art: html`<div class="pg-vs">
        <div class="pg-vs-row"><span class="pg-k">Owner, this run</span><div class="pg-bar own"><i style="width:${Math.max(0.6, (own / copier) * 100)}%"></i></div><span class="pg-vs-n"><b>${own}</b> tries: ${s.pin.length} + ${s.rounds.map(r => r.length).join(' + ')}</span></div>
        <div class="pg-vs-row"><span class="pg-k">An attacker, on average</span><div class="pg-bar cop"><i style="width:100%"></i></div><span class="pg-vs-n"><b>${fmt(copier)}</b> tries: ${p} × ${p} × ${p}</span></div>
        <p class="muted small">To scale, the owner’s bar would be ${fmt(copier / own)} times thinner than the attacker’s: too thin to see. An attacker gets ${WINDOW} tries before confirmation, so it gets in about ${onceIn(1 - (1 - 1 / copier) ** WINDOW)}.</p>
      </div>
      <p class="pg-next muted">Next: change the settings and run spends yourself.</p>`,
  };
}

// ── Try it yourself ──────────────────────────────────────────────────────────────────────────

interface Lab {
  c: PlayConfig; o: Owner; a: Copier; phase: 'idle' | 'owner' | 'copier' | 'done'; od: { owner: number; copier: number; win: number };
  /** watch a spend run itself, or play it by hand */
  mode: 'auto' | 'hand';
  /** by hand: the entries picked for the next try, the stage last tried, its tries, and what just happened */
  pick: number[]; hs: number; hist: boolean[]; note: string;
}

function seg(key: keyof PlayConfig, label: string, opts: [number, string][], cur: number): Html {
  return html`<div class="pg-seg"><span>${label}</span><span class="pg-opts" role="group" aria-label="${label}">${opts.map(([v, name]) =>
    html`<button type="button" data-set="${key}" data-v="${v}" class="${v === cur ? 'on' : ''}" aria-pressed="${v === cur}">${name}</button>`)}</span></div>`;
}

/** How often an attacker gets in: 'once in 168,000 spends'. */
const onceIn = (win: number): string => `once in ${fmt(1 / win)} spends`;
/** How the settings hold up: the attacker's chance within the window. */
const strength = (win: number): [string, string] =>
  win >= 0.01 ? ['weak', `Weak: the attacker gets in about ${onceIn(win)}`]
  : win >= 0.001 ? ['fair', `Fair: the attacker gets in about ${onceIn(win)}`]
  : ['strong', `Strong: the attacker gets in about ${onceIn(win)}`];

const tallyText = (k: number, n: number): string => (k === 0 ? 'passed the pin' : k === n - 1 ? `passed ${allOf(n)}` : 'passed the pin and round 1');

function attackerLane(L: Lab, copying: boolean): Html {
  const { o, a, c } = L, n = c.rounds + 1, p = 2 ** c.bits;
  const ks = Array.from({ length: n }, (_, k) => k);
  const open = copying ? revealed(o) : [];
  const cuts = copying ? copierCuts(o) : [];
  return html`<div class="pg-lane pg-copier${copying ? '' : ' idle'}">
    <div class="pg-lane-head"><strong>Attacker</strong><span class="mono muted small">${a.tries} tries</span></div>
    <div class="pg-row pg-row-solo">${txView({ to: 'Mallory', lock: a.tries }, 'tweak')}</div>
    <div class="pg-copied small">${copying ? html`<span class="muted">copied secrets:</span> ${open.map(j => html`<span class="pg-chip open mono">#${j + 1}</span>`)}` : html`<span class="muted">Waits for the owner’s broadcast.</span>`}</div>
    <div class="pg-stages">${ks.map(k => stageRow(k, a.last ? a.last.rs[k] : null, c.bits, cuts[k] ?? []))}</div>
    ${copying ? html`<div class="pg-tally">${ks.map(k => html`<span><b>${a.passed[k]}</b> ${tallyText(k, n)} <i class="muted">· about 1 in ${fmt(p ** (k + 1))}</i></span>`)}</div>
    <div class="pg-clock"><div class="pg-rail"><i style="width:${(a.tries / WINDOW) * 100}%"></i></div><span class="muted small">${a.tries} of ${WINDOW} tries before the owner’s transaction confirms</span></div>` : ''}
  </div>`;
}

const sameChoice = (x: number[], y: number[]): boolean => x.length === y.length && x.every(j => y.includes(j));

/** Play it yourself: the owner's dials by hand (with a search to finish a stage), then the attacker's. */
function handView(L: Lab, seeking: boolean): Html {
  const { o, a, c } = L, k = o.stage, b = c.bits, p = 2 ** b, n = c.rounds + 1;
  const ks = Array.from({ length: n }, (_, j) => j);
  const copying = L.phase === 'copier' || L.phase === 'done';
  const reached = isDone(o) ? 9 : k;
  const off = seeking ? ' disabled' : '';
  const ownerRows = html`<div class="pg-stages">${ks.map(j => stageRow(j, j <= reached ? o.last[j] : null, b, j <= reached ? (o.last[j]?.del ?? []) : []))}</div>`;
  const hist = L.hist.length ? html`<div class="pg-count">${dots(L.hist)}<span>${STAGE[L.hs]}: ${L.hist.length} ${L.hist.length === 1 ? 'try' : 'tries'}${L.hist[L.hist.length - 1] ? ', passes' : ''}</span></div>` : '';
  let main: Html, side: Html;
  if (copying) {
    main = attackerLane(L, true);
    side = html`<p>Now be the attacker. You copied the secrets of ${list(revealed(o))}, and no others, so every round must open the same entries and delete the same dummies: the script copies are frozen. Your one dial is your own transaction, and each tweak redraws <strong>all ${word(n)} puzzles at once</strong>.</p>
      ${L.phase === 'copier' ? html`<div class="pg-ctl"><button type="button" class="primary" data-act="hand-tweak"${off}>Try one tweak</button><button type="button" data-act="lab-run">${seeking ? html`${icon.pause()} Pause` : html`${icon.play()} Run the rest of the ${WINDOW}`}</button></div>` : html`<div class="pg-ctl"><button type="button" class="primary" data-act="lab-reset">${icon.restart()} Play another spend</button></div>`}`;
  } else if (isDone(o)) {
    main = html`${ownerRows}<div class="pg-broadcast">${icon.arrow()} Ready to broadcast. It reveals: ${revealed(o).map(j => html`<span class="pg-chip open mono">#${j + 1}</span>`)}</div>`;
    side = html`<p>${allOf(n).replace(/^./, x => x.toUpperCase())} puzzles pass, solved one after another: <strong>${o.tries.slice(0, n).join(' + ')} = ${o.total} tries</strong>. Broadcasting shows everyone the secrets you revealed.</p>
      <div class="pg-ctl"><button type="button" class="primary" data-act="hand-cast">${icon.arrow()} Broadcast, then play the attacker</button></div>`;
  } else if (k === 0) {
    main = pipe(o.tx, false, { seed: o.seed, n: c.n, r1: [], r2: [], pick: [], t: 0 }, L.hs === 0 && L.hist.length ? o.last[0] : null, b);
    side = html`<p><strong>The pin.</strong> Your dial is nLockTime. Each new value gives a new sighash, a new key and a new hash; about 1 in ${p} passes${c.menu > 1 ? ` (each try checks ${c.menu} keys)` : ''}.</p>
      <div class="pg-ctl"><button type="button" class="primary" data-act="hand-pin"${off}>Try nLockTime ${o.tx.lock + 1}</button><button type="button" data-act="hand-seek">${seeking ? html`${icon.pause()} Pause` : 'Search until one passes'}</button></div>`;
  } else {
    const t = c.t[k - 1], { all, left } = choicesLeft(o);
    const last = o.last[k], r = last && sameChoice(last.del, L.pick) ? last : null;
    const full = L.pick.length === t, tried = full && wasTried(o, L.pick);
    main = pipe(o.tx, true, { seed: o.seed, n: c.n, r1: k === 2 ? o.S[0] : [], r2: [], pick: L.pick, t }, r, b, true);
    side = html`<p><strong>Round ${k}.</strong> Pick ${word(t)} entries in the script copy${k === 2 ? ', not round 1’s' : ''}. Revealing their secrets opens them, and the check deletes their dummies from its copy, so <strong>every choice gives a new sighash</strong> while the transaction stays the same. ${fmt(all)} choices; about 1 in ${p} passes.</p>
      <div class="pg-ctl"><button type="button" class="primary" data-act="hand-try"${!full || tried || seeking ? ' disabled' : ''}>${!full ? `Pick ${word(t - L.pick.length)} more` : tried ? 'Change a pick to try again' : `Reveal ${list(L.pick)} and try`}</button><button type="button" data-act="hand-rand"${off}>Try a random choice</button><button type="button" data-act="hand-seek">${seeking ? html`${icon.pause()} Pause` : 'Search the rest'}</button></div>
      ${tried && !r ? html`<p class="pg-warn">Already tried: the same deletions give the same sighash. Change a pick.</p>` : ''}
      <span class="muted small">${fmt(all - left)} of ${fmt(all)} choices tried this round</span>`;
  }
  return html`<div class="pg-hand">
    <div class="pg-hand-main">${main}</div>
    <div class="pg-hand-side">
      <div class="pg-hand-role"><span>You are the ${copying ? 'attacker' : 'owner'}</span><span class="mono muted small">${copying ? `${a.tries} of ${WINDOW} tries` : `${o.total} tries`}${L.phase !== 'done' && (o.total || copying) ? html` · <button type="button" class="link" data-act="lab-reset">start over</button>` : ''}</span></div>
      ${side}
      ${copying ? '' : hist}
      ${copying || isDone(o) ? '' : ownerRows}
    </div>
  </div>`;
}

function labView(L: Lab, running: boolean): Html {
  const { o, a, c } = L, n = c.rounds + 1;
  const ks = Array.from({ length: n }, (_, k) => k);
  const reached = isDone(o) ? 9 : o.stage;
  const copying = L.phase === 'copier' || L.phase === 'done';
  const open = copying ? revealed(o) : [];
  const hand = L.mode === 'hand';
  const status: [string, string] =
    hand && (L.phase === 'idle' || L.phase === 'owner') ? [L.note.startsWith('✓') ? 'ok' : '', L.note.replace(/^✓ /, '')]
    : L.phase === 'idle' ? ['', 'Choose the settings, then run a spend.']
    : L.phase === 'owner' ? ['', o.restarted ? 'No choice passes this round: a new nLockTime, and the pin again.' : `The owner is solving ${['the pin', 'round 1', 'round 2'][o.stage]}.`]
    : L.phase === 'copier' ? ['', `Every puzzle passes. The owner broadcast, revealing ${list(open)}. The attacker has ${WINDOW} tries.`]
    : a.ok ? ['bad', `The attacker passed ${allOf(n)} at once on try ${a.tries} and redirected the coin. With these settings it needs about ${fmt(L.od.copier)} tries and had ${WINDOW}, so this happens about ${onceIn(L.od.win)}. Make a try rarer and watch its chances fall. For real it needs about 2¹²⁸.`]
    : ['ok', `${WINDOW} tries and the attacker never passed ${allOf(n)} at once. The owner’s transaction confirmed.`];
  const sel = o.sel ?? [], r1 = o.S[0] ?? [], r2 = o.S[1] ?? [];
  return html`<div class="pg-lab">
    <div class="pg-lab-bar">
      ${hand ? '' : html`<div class="pg-lab-btns"><button type="button" class="primary" data-act="lab-run">${running ? html`${icon.pause()} Pause` : L.phase === 'owner' || L.phase === 'copier' ? html`${icon.play()} Resume` : L.phase === 'done' ? html`${icon.restart()} Run another spend` : html`${icon.play()} Run a spend`}</button></div>`}
      <div class="pg-segs">
        <div class="pg-seg"><span>Mode</span><span class="pg-opts" role="group" aria-label="Mode">${([['mode-auto', 'Watch', !hand], ['mode-hand', 'Play by hand', hand]] as const).map(([act, name, on]) =>
          html`<button type="button" data-act="${act}" class="${on ? 'on' : ''}" aria-pressed="${on}">${name}</button>`)}</span></div>
        ${seg('bits', 'One try passes', [[6, '1 in 64'], [7, '1 in 128'], [8, '1 in 256']], c.bits)}
        ${seg('n', 'Table', [[16, '16'], [24, '24'], [32, '32']], c.n)}
        ${seg('menu', 'Owner’s menu', [[1, '1 key'], [4, '4 keys']], c.menu)}
      </div>
    </div>
    <p class="pg-lab-odds"><span class="pg-strength ${strength(L.od.win)[0]}">${strength(L.od.win)[1]}</span> With these settings the owner needs about <strong>${fmt(L.od.owner)}</strong> tries on average, and an attacker about <strong>${fmt(L.od.copier)}</strong>.${c.menu > 1 ? ' The menu gives the owner several keys per try; an attacker saw only the one the owner used.' : ''}</p>
    <div class="pg-msg ${status[0]}" aria-live="polite">${status[1]}</div>
    ${hand ? handView(L, running) : html`<div class="pg-lanes">
      <div class="pg-lane pg-owner${copying ? ' idle' : ''}">
        <div class="pg-lane-head"><strong>Owner</strong><span class="mono muted small">${o.total} tries</span></div>
        <div class="pg-row pg-row-solo">${txView(o.tx, 'nLockTime')}</div>
        <div class="pg-cells">${Array.from({ length: c.n }, (_, j) => html`<span class="pg-lc ${r1.includes(j) ? 'r1' : r2.includes(j) ? 'r2' : sel.includes(j) ? 'sel' : ''}${open.includes(j) ? ' open' : ''}">${j + 1}</span>`)}</div>
        <div class="pg-stages">${ks.map(k => stageRow(k, k <= reached ? o.last[k] : null, c.bits, k <= reached ? (o.last[k]?.del ?? []) : []))}</div>
      </div>
      ${attackerLane(L, copying)}
    </div>`}
  </div>`;
}

// ── page ─────────────────────────────────────────────────────────────────────────────────────

export async function playgroundPage(ctx: PageCtx): Promise<void> {
  const net = ctx.net;
  const cfg: PlayConfig = { n: 24, t: [2, 3], bits: 8, menu: 1, rounds: 2 };
  // a run whose stages each take a typical number of tries and the attacker fails, as it almost always
  // does (about once in 168,000 spends it wins): the playback shows the rule, not a fluke
  const typical = (x: Script): boolean => {
    const p = 2 ** cfg.bits, ok = (n: number): boolean => n >= Math.max(3, p / 3) && n <= 2 * p;
    return !x.stolen && ok(x.pin.length) && x.rounds.every(r => ok(r.length));
  };
  const newRun = (): Script => {
    let x = playScript(cfg, 1 + Math.floor(Math.random() * 1e9), WINDOW);
    for (let i = 0; i < 200 && !typical(x); i++) x = playScript(cfg, 1 + Math.floor(Math.random() * 1e9), WINDOW);
    return x;
  };
  let s = newRun();
  let step = 0, f = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Try it yourself: a live run with settings of your own
  const labCfg: PlayConfig = { n: 24, t: [2, 3], bits: 8, menu: 1, rounds: 2 };
  let labMode: Lab['mode'] = 'auto';
  const freshLab = (): Lab => {
    const c = { ...labCfg, t: [...labCfg.t] };
    return { c, o: newOwner(c, 1 + Math.floor(Math.random() * 1e9)), a: newCopier(), phase: labMode === 'hand' ? 'owner' : 'idle', od: odds(c, WINDOW),
      mode: labMode, pick: [], hs: 0, hist: [], note: 'Start with the pin: try values of nLockTime until one passes.' };
  };
  let lab = freshLab();
  let labTimer: ReturnType<typeof setInterval> | null = null;

  ctx.render(html`
  <section class="learn-hero pg-hero">
    <div class="kicker">Toy Playground</div>
    <h1 class="display">Easy one at a time,<br> <span class="shine">hopeless</span> all at once</h1>
    <p class="lede">A ${SCHEME.name} spend in five short steps, with the puzzles shrunk so they solve in seconds. Watch the owner solve them one after another, then watch an attacker try to solve them all at once. Then try it yourself: change the settings, or play the owner and pick what to reveal.</p>
  </section>
  <section class="card pg" id="pg-live" aria-label="Toy Playground"></section>
  <details class="pg-real">
    <summary>What the toy playground simplifies</summary>
    <p class="muted small">Scaled down so each step solves in seconds and fits a screen. The rules are the real ones: three puzzles in turn, a fresh script copy for every check, and an attacker whose choices are frozen.</p>
    <table class="tbl"><thead><tr><th></th><th>Toy playground</th><th>${SCHEME.name}</th></tr></thead><tbody>
      <tr><td>Table</td><td>${cfg.n} entries in the steps; 16, 24 or 32 when you try it yourself</td><td>109 entries</td></tr>
      <tr><td>Entries opened</td><td>2 in Round 1, then 3 of the ${cfg.n - 2} left: ${fmt(choose(cfg.n, 2))} then ${fmt(choose(cfg.n - 2, 3))} choices</td><td>8 in Round 1, then 9 of the 101 left: about 2${sup(Math.log2(choose(109, 8)))} then 2${sup(Math.log2(choose(101, 9)))} choices</td></tr>
      <tr><td>Dummies deleted per try</td><td>none at the pin, 2, then 3, each from a fresh copy</td><td>none at the pin, 8, then 9, each from a fresh copy</td></tr>
      <tr><td>One try passes</td><td>1 in 256 in the steps; 1 in 64, 128 or 256 when you try it yourself: the first 6 to 8 bits must be 0011 0000</td><td>about 1 in 2⁴⁵·⁴: all 32 bytes must be a strict DER signature</td></tr>
      <tr><td>Hashes</td><td>a 32-bit mixing function stands in for the sighash, key recovery and SHA-256</td><td>double SHA-256, ECDSA key recovery, SHA-256</td></tr>
      <tr><td>Opening an entry</td><td>the secret, in both rounds</td><td>the secret in Round 1 (checked by HASH160), SHA-256 of it in Round 2 (RIPEMD160): one table, two depths</td></tr>
      <tr><td>The pin’s dial</td><td>nLockTime</td><td>nLockTime and nSequence</td></tr>
      <tr><td>Keys per try</td><td>1</td><td>several forms of each key, and a menu of 72, 192 and 64 keys per curve multiplication for the owner only</td></tr>
      <tr><td>The attacker’s window</td><td>${WINDOW} tries</td><td>until a block confirms the owner’s transaction</td></tr>
      <tr><td>Left out</td><td>the ECDSA co-signature</td><td>an ordinary ECDSA signature also opens the script, so an attacker without a quantum computer must break it too</td></tr>
      <tr><td>The work</td><td>hundreds of tries for the owner; hundreds of thousands to millions for an attacker</td><td>about 2⁴⁷ for the owner (GPU-hours), 2¹²⁸ for an attacker (2⁶⁴ on a quantum computer)</td></tr>
    </tbody></table>
  </details>`);

  const live = document.getElementById('pg-live');
  if (!live) return;

  const frames = (k: number): number => [s.pin.length, s.rounds[0].length, s.rounds[1]?.length ?? 0, s.copier.length, 0, 0][k];
  const stopLab = (): void => { if (labTimer) { clearInterval(labTimer); labTimer = null; } };
  const stop = (): void => { if (timer) { clearInterval(timer); timer = null; } stopLab(); };

  const draw = (): void => {
    if (ctx.stale()) { stop(); return; }
    const v: View = step === LAB
      ? { cap: lab.mode === 'hand'
          ? html`<p>Play the owner yourself. Turn the pin’s dial until it passes, then in each round <strong>pick which entries to reveal</strong>: the check deletes their dummy signatures from its copy of the script, so each choice gives a new sighash. At 1 in ${2 ** lab.c.bits} a puzzle takes about ${2 ** lab.c.bits} tries, so try a few by hand and let the search finish, as the owner’s GPU does. Then broadcast, and play the attacker.</p>`
          : html`<p>Run whole spends with settings of your own. A likelier try helps both sides, a bigger table gives the owner more choices, and a menu helps only the owner. Even the weakest setting leaves the attacker needing <strong>hundreds of thousands of tries</strong> for its ${WINDOW}, and the strongest millions. The real scheme is about 2¹²⁸.</p>`,
        art: labView(lab, !!labTimer) }
      : stepView(net, s, step, f, cfg);
    const playing = !!timer;
    const f0 = document.activeElement as HTMLElement | null;
    const keep = f0 && live.contains(f0) ? (f0.dataset.go ? `[data-go="${f0.dataset.go}"]` : f0.dataset.act ? `[data-act="${f0.dataset.act}"]` : f0.dataset.set ? `[data-set="${f0.dataset.set}"][data-v="${f0.dataset.v}"]` : f0.dataset.ent ? `[data-ent="${f0.dataset.ent}"]` : null) : null;
    mount(live, html`
      <nav class="pg-steps" aria-label="Steps">${STEPS.map((name, i) => html`<button type="button" data-go="${i}" class="${i === step ? 'on' : i < step ? 'done' : ''}${i === LAB ? ' try' : ''}"${i === step ? html` aria-current="step"` : ''}><span class="pg-n">${i === LAB ? icon.play() : i < step ? icon.check() : i + 1}</span>${name}</button>`)}</nav>
      ${scaleStrip(step, step === LAB ? lab.c : cfg)}
      <div class="pg-body${step === LAB ? ' lab' : ''}">
        <div class="pg-cap"><div class="pg-stepno">Step ${step + 1} of ${STEPS.length}</div><h2>${STEPS[step]}</h2>${v.cap}</div>
        <div class="pg-art">${v.art}</div>
      </div>
      <div class="pg-foot">
        <button type="button" data-act="back"${step === 0 ? ' disabled' : ''}>Back</button>
        <span class="pg-foot-mid">${step < 4 ? html`<button type="button" data-act="replay">${playing ? html`${icon.pause()} Skip to the end` : html`${icon.restart()} Replay`}</button>` : step === 4 ? html`<button type="button" data-act="again">${icon.restart()} Play again from step 1</button>` : ''}</span>
        <button type="button" class="primary" data-act="next"${step === STEPS.length - 1 ? ' disabled' : ''}>Next ${icon.arrow()}</button>
      </div>`);
    if (keep) (live.querySelector(keep) as HTMLElement | null)?.focus();
    // on a narrow screen the tabs scroll sideways: keep this step's tab in view
    const nav = live.querySelector('.pg-steps') as HTMLElement | null, on = nav?.querySelector('.on') as HTMLElement | null;
    if (nav && on && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = on.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
  };
  /** After Back or Next at the foot of a long step, bring the new step's top back into view. */
  const toTop = (): void => {
    const bar = document.querySelector('.top')?.getBoundingClientRect().bottom ?? 0;
    const top = live.getBoundingClientRect().top;
    if (top < bar) window.scrollTo({ top: window.scrollY + top - bar - 12, behavior: reduced ? 'auto' : 'smooth' });
  };

  /** Show step k, playing its tries back one by one (all at once under reduced motion). */
  const enter = (k: number): void => {
    stop(); step = k; f = 0;
    const n = frames(k);
    if (reduced || n === 0) { f = n; draw(); return; }
    const ms = Math.max(16, Math.min(SPEED[k], MAX_MS / n));
    timer = setInterval(() => {
      if (ctx.stale()) { stop(); return; }
      f++;
      if (f >= n) stop();
      draw();
    }, ms);
    draw();
  };

  /** One beat of a live run: an owner try, or two copier tries once the owner has broadcast. */
  const labStep = (): void => {
    const L = lab;
    if (L.phase === 'idle') L.phase = 'owner';
    if (L.phase === 'owner') {
      const per = Math.max(1, Math.round(L.od.owner / 40));   // about 40 beats for the owner, whatever the settings
      for (let i = 0; i < per && !isDone(L.o); i++) ownerStep(L.o);
      if (isDone(L.o)) L.phase = 'copier';
      return;
    }
    for (let i = 0; i < 2 && L.phase === 'copier'; i++) {
      copierStep(L.a, L.o);
      if (L.a.ok || L.a.tries >= WINDOW) L.phase = 'done';
    }
  };
  const labRun = (): void => {
    if (labTimer) { stopLab(); draw(); return; }
    if (lab.phase === 'done') lab = freshLab();
    if (reduced) { while (lab.phase !== 'done') labStep(); draw(); return; }
    labTimer = setInterval(() => {
      if (ctx.stale()) { stop(); return; }
      labStep();
      if (lab.phase === 'done') stopLab();
      draw();
    }, 60);
    draw();
  };

  // ── by hand ──
  const REPIN = 'None of this round’s choices passes, so the transaction needs a new nLockTime: back to the pin.';
  /** Note a try at stage k and say what happened. */
  const record = (L: Lab, k: number, r: StageTry, pick: number[]): void => {
    if (L.hs !== k || (L.hist.length && L.hist[L.hist.length - 1])) { L.hs = k; L.hist = []; }
    L.hist.push(r.ok);
    const t2 = L.c.t[1];
    if (k === 0) L.note = r.ok ? `✓ nLockTime ${L.o.tx.lock} passes the pin, and the transaction is fixed now. Pick ${word(L.c.t[0])} entries to reveal.` : `nLockTime ${L.o.tx.lock} fails. Each new value gives a new sighash.`;
    else if (!r.ok) L.note = `Revealing ${list(pick)} deletes their dummies and gives sighash ${hex(r.z)}, but its key’s hash fails. Change a pick.`;
    else if (isDone(L.o)) L.note = `✓ Round ${k} passes with ${list(pick)}. Every puzzle passes.`;
    else L.note = `✓ Round 1 passes with ${list(pick)}. Now pick ${word(t2)} more, from the entries round 1 did not use: a fresh script copy, so round 1’s dummies are back.`;
    L.pick = r.ok ? [] : pick.slice();
  };
  /** One try on the owner's behalf; true once the stage is over. */
  const handAuto = (L: Lab): boolean => {
    const o = L.o, k = o.stage;
    ownerStep(o);
    if (o.restarted) { L.hist = []; L.pick = []; L.note = REPIN; return true; }
    const r = o.last[k]!;
    record(L, k, r, k === 0 ? [] : r.del);
    return r.ok;
  };
  const handSeek = (): void => {
    if (labTimer) { stopLab(); draw(); return; }
    const L = lab;
    if (L.phase !== 'owner' || isDone(L.o)) return;
    const pK = 1 - (1 - 2 ** -L.c.bits) ** L.c.menu, per = Math.max(1, Math.round(1 / pK / 30));
    const beat = (): boolean => { for (let i = 0; i < per; i++) if (handAuto(L)) return true; return false; };
    if (reduced) { while (!beat()); draw(); return; }
    labTimer = setInterval(() => { if (ctx.stale()) { stop(); return; } if (beat()) stopLab(); draw(); }, 60);
    draw();
  };
  const handTry = (pick: number[]): void => {
    const L = lab, o = L.o, k = o.stage;
    const r = roundTry(o, pick);
    record(L, k, r, pick);
    if (!r.ok && choicesLeft(o).left === 0) { repin(o); L.hist = []; L.pick = []; L.note = REPIN; }
  };
  const handClick = (act: string | undefined, ent: string | undefined): void => {
    const L = lab, o = L.o, k = o.stage;
    if (labTimer && act !== 'lab-run') return;
    if (ent !== undefined && (k === 1 || k === 2)) {
      const j = Number(ent), t = L.c.t[k - 1];
      L.pick = L.pick.includes(j) ? L.pick.filter(x => x !== j) : [...L.pick, j].slice(-t);
    } else if (act === 'hand-pin' && k === 0) record(L, 0, pinTry(o), []);
    else if (act === 'hand-try' && (k === 1 || k === 2) && L.pick.length === L.c.t[k - 1] && !wasTried(o, L.pick)) handTry(L.pick.slice());
    else if (act === 'hand-rand' && (k === 1 || k === 2)) {
      let pick: number[] | undefined;
      while ((pick = o.queue.pop()) && wasTried(o, pick));
      if (pick) handTry(pick); else { repin(o); L.hist = []; L.pick = []; L.note = REPIN; }
    } else if (act === 'hand-seek') { handSeek(); return; }
    else if (act === 'hand-cast' && isDone(o)) L.phase = 'copier';
    else if (act === 'hand-tweak' && L.phase === 'copier') { copierStep(L.a, o); if (L.a.ok || L.a.tries >= WINDOW) L.phase = 'done'; }
    else return;
    draw();
  };

  ctx.onClick((_e, t) => {
    const b = t.closest('button') as HTMLButtonElement | null;
    if (!b || !live.contains(b)) return;
    const act = b.dataset.act;
    if (b.dataset.go) enter(Number(b.dataset.go));
    else if (act === 'next' && step < STEPS.length - 1) { enter(step + 1); toTop(); }
    else if (act === 'back' && step > 0) { enter(step - 1); toTop(); }
    else if (act === 'replay') { if (timer) { stop(); f = frames(step); draw(); } else enter(step); }
    else if (act === 'again') { s = newRun(); enter(0); toTop(); }
    else if (act === 'lab-run') labRun();
    else if (act === 'mode-auto' || act === 'mode-hand') { stopLab(); labMode = act === 'mode-hand' ? 'hand' : 'auto'; lab = freshLab(); draw(); }
    else if (act?.startsWith('hand-') || b.dataset.ent !== undefined) handClick(act, b.dataset.ent);
    else if (act === 'lab-reset') { stopLab(); lab = freshLab(); draw(); }
    else if (b.dataset.set) {
      (labCfg as unknown as Record<string, number>)[b.dataset.set] = Number(b.dataset.v);
      stopLab(); lab = freshLab(); draw();
    }
  });
  enter(0);
}
