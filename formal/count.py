"""The count: SEC and the exposure figures, assembled from the exact DER density and pqb's parameters.

Inputs:

  density.py       a uniform 32-byte string is a DER signature with probability p (exact, here);
  the config       m_i, the number of key byte strings stage i accepts per digest, and the
                   round sizes t and menu widths, read from pqb's published numbers (the
                   whitepaper's Section 5 derives m_i; it is not re-checked here);
  the whitepaper   an accepted spend has the honest shape: per round, t_r distinct table entries
                   opened with real preimages, one menu entry per stage, one recovered key per
                   stage whose SHA-256 is a DER signature.  Taken as given here.

ONE FURTHER ASSUMPTION is used and is not proved anywhere: for transactions and selections the
forger has not tried before, the digests SHA256(key) behave as independent uniform 32-byte
strings (the whitepaper's A2).  Under it:

  * a transaction passes stage i with probability at most  S_i * m_i * p,  where S_i is the
    number of (selection, menu entry) choices the forger can open in that stage (union bound
    over their choices and the m_i accepted keys);
  * the three stages are independent, so a transaction passes all of them with probability at
    most  prod_i S_i m_i p;
  * the expected number of transactions they must try is at least the reciprocal:

        SEC = sum_i ( log2(1/p) - log2 m_i ) - log2(prod_i S_i).

With one witness, soundness leaves S_i = 1 for every stage.  The exposure figures are the same
formula with the S_i that extra disclosed secrets allow.

"Grover = SEC / 2" is the query count of Grover search over transactions.  That it is the best
quantum attack is NOT established here.
"""
import itertools
import math
from fractions import Fraction

import density


def selections(known_raw, known_hashed, t1, t2):
    """Honest-shaped pairs of rounds a forger can open, by enumeration.

    known_raw:    entries whose round-1 value (the secret) they know;
    known_hashed: entries whose round-2 value (SHA256 of the secret) they know.  Knowing the
                  secret gives its hash, so known_raw is a subset.
    Round 1 opens t1 entries from known_raw; round 2 opens t2 other entries from known_hashed.
    """
    assert set(known_raw) <= set(known_hashed)
    n = 0
    for first in itertools.combinations(sorted(known_raw), t1):
        rest = sorted(set(known_hashed) - set(first))
        n += sum(1 for _ in itertools.combinations(rest, t2))
    return n


def selections_formula(n_raw, n_hashed, t1, t2):
    return math.comb(n_raw, t1) * math.comb(n_hashed - t1, t2)


def sec_bits(m, p=None, choices=1):
    """SEC for stage multiplicities `m` and `choices` = prod_i S_i."""
    p = p if p is not None else density.density()
    per_stage = -math.log2(p)
    return sum(per_stage - math.log2(mi) for mi in m) - math.log2(choices)


def report(m=(6, 12, 4), t=(8, 9), menu_k=(12, 16, 16)):
    """Every figure of the whitepaper's Section 5 that this directory can reproduce."""
    t1, t2 = t
    p = density.density()
    base = sec_bits(m, p)
    one = t1 + t2                                    # entries one witness opens
    cases = {
        # one witness: exactly the honest selection and the one menu entry per stage
        'one witness': selections_formula(t1, one, t1, t2),
        # one further secret: one more entry usable in either round
        'one witness + one extra secret': selections_formula(t1 + 1, one + 1, t1, t2),
        # the menu points (outsourced search) reach a discrete-log oracle: every menu entry
        'one witness + the menu': math.prod(menu_k),
        # a second witness over disjoint entries, and a second menu entry per stage
        'two witnesses': selections_formula(2 * t1, 2 * one, t1, t2) * 2 ** len(m),
    }
    out = {'log2_inv_p': -math.log2(p), 'm': list(m)}
    for name, choices in cases.items():
        sec = sec_bits(m, p, choices)
        out[name] = dict(choices=choices, sec=sec, grover=sec / 2, lost_grover=(base - sec) / 2)
    return out


if __name__ == '__main__':
    r = report()
    print('log2(1/p) = %.4f per stage, m = %s' % (r['log2_inv_p'], r['m']))
    for name in ('one witness', 'one witness + one extra secret', 'one witness + the menu',
                 'two witnesses'):
        c = r[name]
        print('%-32s choices 2^%-6.3f SEC %7.3f  Grover %6.3f  (-%.2f)'
              % (name, math.log2(c['choices']), c['sec'], c['grover'], c['lost_grover']))
    f = density.single_family_fraction()
    print('honest SIGHASH_SINGLE filter: %.4f bits per stage' % math.log2(1 / (1 - f)))
    assert Fraction(1, 32) == f
