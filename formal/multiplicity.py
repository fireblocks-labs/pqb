"""Key multiplicity: how many byte strings does a stage accept as "the recovered key"?

`Multiplicity.lean` proves the algebra: the points that verify a fixed signature (r, s) on a
digest z are exactly  Q = r^-1 (s R - z G)  for the points R != O whose x-coordinate reduces to
r mod n, and R -> Q is a bijection.  This file does the parts that are about a particular curve
and a particular library:

  A. the model is ECDSA.  On small curves y^2 = x^3 + 7 of prime order, real ECDSA verification
     (r, s in [1, n-1], X != O, x(X) mod n == r) is compared with the theorem's set for EVERY
     r, s, z and EVERY key.  This covers what the Lean file abstracts: the reduction of x mod
     n, the two candidates x = r and x = r + n, and the degenerate key Q = O.

  B. the count on secp256k1.  For a signature with this r, the points R are lift_x(r) and, when
     r + n < p and it is on the curve, lift_x(r + n), each with two parities: 2 or 4.

  C. the encodings.  libsecp256k1 (the consensus library, through coincurve) parses exactly
     three encodings of a point: compressed, uncompressed, and the hybrid one whose prefix
     matches the parity of y.  A stage with OP_SIZE <33> OP_EQUALVERIFY accepts one.

  D. the shipped lock.  For each stage's menu, m = (points) x (encodings) equals the published
     6 / 12 / 4, every predicted key in every allowed encoding verifies under libsecp256k1,
     the m byte strings are distinct, and other keys do not verify.

So for the forger: given the revealed menu entry and a digest, a stage accepts at most m key
byte strings (exactly m unless s R = z G for one of the points, which needs one specific z).
"""
import hashlib
import sys

P = 2**256 - 2**32 - 977
N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141
GX = 0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798
GY = 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8


# ------------------------------------------------------------------ y^2 = x^3 + 7 over F_p
def ec_add(a, b, p):
    """Affine addition; None is the point at infinity."""
    if a is None:
        return b
    if b is None:
        return a
    (x1, y1), (x2, y2) = a, b
    if x1 == x2 and (y1 + y2) % p == 0:
        return None
    if a == b:
        lam = 3 * x1 * x1 * pow(2 * y1, -1, p) % p
    else:
        lam = (y2 - y1) * pow(x2 - x1, -1, p) % p
    x3 = (lam * lam - x1 - x2) % p
    return x3, (lam * (x1 - x3) - y1) % p


def ec_mul(k, a, p):
    out = None
    while k:
        if k & 1:
            out = ec_add(out, a, p)
        a = ec_add(a, a, p)
        k >>= 1
    return out


def ec_neg(a, p):
    return None if a is None else (a[0], (-a[1]) % p)


# ------------------------------------------------------------------ A. small curves, exhaustive
def toy_curve(p):
    """(n, [k*G for k in range(n)]) for y^2 = x^3 + 7 over F_p; requires prime order n."""
    pts = [(x, y) for x in range(p) for y in range(p) if (y * y - x**3 - 7) % p == 0]
    n = len(pts) + 1
    assert n > 2 and all(n % d for d in range(2, int(n**0.5) + 1)), 'order is not prime'
    g = pts[0]
    table = [None]
    for _ in range(n - 1):
        table.append(ec_add(table[-1], g, p))
    assert ec_add(table[-1], g, p) is None and len(set(table[1:])) == n - 1
    return n, table


def check_toy(p):
    """Compare ECDSA verification with the theorem for every (r, s, z, Q) on the curve mod p.

    Returns a summary; raises AssertionError on the first disagreement.
    """
    n, table = toy_curve(p)
    index = {pt: k for k, pt in enumerate(table)}
    # the points whose x-coordinate reduces to r, as multiples of G
    lifts = {r: [] for r in range(n)}
    for k in range(1, n):
        lifts[table[k][0] % n].append(k)
    four = sum(1 for r in range(1, n) if len(lifts[r]) == 4)
    cases = degenerate = 0
    for r in range(1, n):
        rinv = pow(r, -1, n)
        for s in range(1, n):
            sinv = pow(s, -1, n)
            u2 = r * sinv % n
            for z in range(n):
                u1 = z * sinv % n
                # ECDSA, as specified: X = u1 G + u2 Q, accept iff X != O and x(X) mod n == r
                accepted = set()
                for q in range(1, n):
                    x = (u1 + u2 * q) % n
                    if x != 0 and table[x][0] % n == r:
                        accepted.add(q)
                # the theorem: Q = r^-1 (s R - z G) over the points R with x(R) mod n == r
                predicted, lost = set(), 0
                for k in lifts[r]:
                    q = rinv * (s * k - z) % n
                    if q == 0:
                        lost += 1                          # the recovered "key" is O: not a key
                    else:
                        predicted.add(q)
                assert accepted == predicted, (p, r, s, z, accepted, predicted)
                # distinct points give distinct keys, and at most one of them is O
                assert len(accepted) == len(lifts[r]) - lost and lost <= 1
                degenerate += lost
                cases += 1
    assert all(len(v) in (0, 2, 4) for v in lifts.values())
    assert index[table[1]] == 1
    return dict(p=p, n=n, cases=cases, r_with_four_points=four, degenerate=degenerate)


# ------------------------------------------------------------------ B. secp256k1
def lift_x(x):
    """The two points with this x-coordinate, or [] if x is not on the curve."""
    if not 0 <= x < P:
        return []
    y2 = (pow(x, 3, P) + 7) % P
    y = pow(y2, (P + 1) // 4, P)
    if y * y % P != y2:
        return []
    return [(x, y), (x, P - y)]


def points_for_r(r):
    """Every curve point whose x-coordinate is congruent to r mod n (r in [1, n-1])."""
    out = []
    x = r
    while x < P:
        out += lift_x(x)
        x += N
    return out


def recover(r, s, z, R):
    """r^-1 (s R - z G), or None if that is the point at infinity."""
    t = ec_add(ec_mul(s % N, R, P), ec_neg(ec_mul(z % N, (GX, GY), P), P), P)
    return ec_mul(pow(r, -1, N), t, P) if t is not None else None


def accepted_points(r, s, z):
    return [q for q in (recover(r, s, z, R) for R in points_for_r(r)) if q is not None]


# ------------------------------------------------------------------ C. encodings
def encodings(pt, only_33=False):
    """The encodings of a point that libsecp256k1's parser accepts."""
    x, y = pt
    xb, yb = x.to_bytes(32, 'big'), y.to_bytes(32, 'big')
    comp = bytes([2 | (y & 1)]) + xb
    if only_33:
        return [comp]
    return [comp, b'\x04' + xb + yb, bytes([6 | (y & 1)]) + xb + yb]


def parses(b):
    import coincurve
    try:
        coincurve.PublicKey(b)
        return True
    except Exception:
        return False


def check_encodings(samples=8):
    """libsecp256k1 accepts exactly `encodings(pt)` among the plausible encodings of a point."""
    for i in range(1, samples + 1):
        pt = ec_mul(int.from_bytes(hashlib.sha256(b'enc-%d' % i).digest(), 'big') % N,
                    (GX, GY), P)
        x, y = pt
        xb, yb = x.to_bytes(32, 'big'), y.to_bytes(32, 'big')
        mine = set(encodings(pt))
        assert len(mine) == 3
        # the same x with the other y is the point -P, with its own three encodings
        good = mine | set(encodings((x, P - y)))
        assert len(good) == 6
        candidates = [bytes([pre]) + xb for pre in range(8)]
        candidates += [bytes([pre]) + xb + yb for pre in range(8)]
        candidates += [bytes([pre]) + xb + (P - y).to_bytes(32, 'big') for pre in (4, 6, 7)]
        candidates += [xb, xb + yb, b'\x04' + xb + yb[:-1], b'\x02' + xb + b'\x00']
        for c in candidates:
            assert parses(c) == (c in good), c.hex()
    return True


# ------------------------------------------------------------------ D. the shipped lock
def der_rs(sig):
    lr = sig[3]
    r = int.from_bytes(sig[4:4 + lr], 'big')
    ls = sig[5 + lr]
    return r, int.from_bytes(sig[6 + lr:6 + lr + ls], 'big')


STAGES = ('pinning', 'round 0', 'round 1')        # the generator's section names, in order


def size33_stages(res):
    """Which stages (0 = pin, then the rounds) carry OP_SIZE <33> OP_EQUALVERIFY.

    The guard is found in the script bytes; only the stage boundaries (the offset where each
    section starts) are read from the generator's manifest."""
    import l1gen
    starts = {}
    for rec in res['manifest']['emissions']:
        starts.setdefault(rec['ctx'], rec['off'])
    bounds = [starts[name] for name in STAGES]
    assert bounds == sorted(bounds), bounds
    toks = l1gen.parse_script(res['script'])
    out = set()
    for a, b, c in zip(toks, toks[1:], toks[2:]):
        if a[1] == 0x82 and b[2] == b'\x21' and c[1] == 0x88:  # SIZE <33> EQUALVERIFY
            out.add(sum(1 for x in bounds if a[0] >= x) - 1)
    assert -1 not in out, 'a size guard before the pinning stage'
    return out


def check_lock(res=None, digests=3, entries=2):
    """m per stage of a built lock, and libsecp256k1's agreement on which keys verify."""
    import coincurve
    from pqb import configs, _research  # noqa: F401  (_research puts l1gen on the path)
    import l1gen
    if res is None:
        res = l1gen.build(**dict(configs.get().build_kwargs(), real_puzzles=True))
    only33 = size33_stages(res)
    out = []
    for stage, menu in enumerate([res['menu']] + list(res['rmenu'])):
        rs = [der_rs(sig) for sig in menu['sigs']]
        assert len({r for r, _ in rs}) == 1, 'a menu shares one r'
        r = rs[0][0]
        assert all(sig[-1] == 0x01 for sig in menu['sigs'])
        # Core normalises a high s before verifying; these are low already
        assert all(0 < s <= N // 2 for _, s in rs)
        npts = len(points_for_r(r))
        nenc = 1 if stage in only33 else 3
        m = npts * nenc
        for j in range(min(entries, len(rs))):
            sig, (_, s) = menu['sigs'][j], rs[j]
            for d in range(digests):
                zb = hashlib.sha256(b'digest-%d-%d-%d' % (stage, j, d)).digest()
                z = int.from_bytes(zb, 'big')
                keys = [e for q in accepted_points(r, s, z) for e in encodings(q, nenc == 1)]
                assert len(keys) == m and len(set(keys)) == m
                for k in keys:
                    assert coincurve.PublicKey(k).verify(sig[:-1], zb, hasher=None), k.hex()
                # a key outside the set does not verify: a neighbour, and the key for another z
                other = ec_add(accepted_points(r, s, z)[0], (GX, GY), P)
                wrong = accepted_points(r, s, z + 1)[0]
                for pt in (other, wrong):
                    assert not coincurve.PublicKey(encodings(pt)[0]).verify(
                        sig[:-1], zb, hasher=None)
        out.append(dict(stage=stage, r_bytes=(r.bit_length() + 7) // 8, points=npts,
                        encodings=nenc, m=m, menu_K=len(rs)))
    return out


if __name__ == '__main__':
    for p in (43, 79):
        t = check_toy(p)
        print('A  toy curve p=%d, order %d: ECDSA == theorem on all %d (r, s, z); %d values of '
              'r have 4 points; %d degenerate keys' % (t['p'], t['n'], t['cases'],
                                                       t['r_with_four_points'], t['degenerate']))
    check_encodings()
    print('C  libsecp256k1 parses exactly 3 encodings per point (compressed, uncompressed, '
          'parity-matching hybrid)')
    from pqb import configs
    pub = [s['m'] for s in configs.get().stages]
    got = check_lock()
    for g in got:
        print('D  stage %d: r is %d byte(s), %d points x %d encoding(s) = m = %d  (published %d)'
              % (g['stage'], g['r_bytes'], g['points'], g['encodings'], g['m'], pub[g['stage']]))
    ok = [g['m'] for g in got] == pub
    print('   m %s the published values' % ('matches' if ok else 'DOES NOT MATCH'))
    sys.exit(0 if ok else 1)
