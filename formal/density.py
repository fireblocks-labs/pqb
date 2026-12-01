"""DER density: how often is a uniform 32-byte digest a consensus-valid signature encoding?

Each PQB puzzle is OP_CHECKSIG on SHA256(key) against a fixed public key, with the result
discarded.  Under consensus the only way that opcode fails the script is the DERSIG encoding
check (Bitcoin Core's `IsValidSignatureEncoding`): LOW_S, STRICTENC and NULLFAIL are relay
policy.  So the puzzle predicate is exactly "this 32-byte string passes that function", and

    p = #{ d in {0..255}^32 : IsValidSignatureEncoding(d) } / 2^256.

THE COUNT IS EXACT, and is obtained two independent ways that must agree:

  1. model counting.  The predicate is run on a string whose bytes are unknown.  Whenever it
     reads a byte that has no value yet, the run forks into all 256 values.  A run that returns
     True with k bytes read stands for 256^(32-k) strings.  Nothing about the predicate is
     assumed: no structure, no independence, no list of which bytes matter.

  2. closed form.  A valid string is 30 1d 02 <lr> R 02 <ls> S <hashtype> with lr + ls = 25,
     lr, ls >= 1; an integer of length L has 128 encodings if L = 1 and
     (127*256 + 128) * 256^(L-2) otherwise; the hashtype byte is free.

It also gives the SIGHASH_SINGLE filter exactly: the hashtype byte is free, so the fraction of
solutions with (last byte & 0x1f) == 3 is 8/256 = 1/32, and discarding them costs the honest
spender log2(32/31) bits.

The same count at length 20 bounds the pick2 table's DER screen (`pick2_screen`): v1's HORS
table selects with OP_PICK, which is sound only if no 20-byte script constant parses as strict
DER.  The generator rejects any lock where one does; this gives how often that happens.
"""
import math
from fractions import Fraction


def is_valid_signature_encoding(sig):
    """Bitcoin Core, script/interpreter.cpp, IsValidSignatureEncoding, line for line.

    `sig` is the signature with its trailing hashtype byte.  Only `len()` and indexing are
    used, so it runs unchanged on the lazy string below.
    """
    if len(sig) < 9:
        return False
    if len(sig) > 73:
        return False
    if sig[0] != 0x30:
        return False
    if sig[1] != len(sig) - 3:
        return False
    len_r = sig[3]
    if 5 + len_r >= len(sig):
        return False
    len_s = sig[5 + len_r]
    if len_r + len_s + 7 != len(sig):
        return False
    if sig[2] != 0x02:
        return False
    if len_r == 0:
        return False
    if sig[4] & 0x80:
        return False
    if len_r > 1 and sig[4] == 0x00 and not (sig[5] & 0x80):
        return False
    if sig[len_r + 4] != 0x02:
        return False
    if len_s == 0:
        return False
    if sig[len_r + 6] & 0x80:
        return False
    if len_s > 1 and sig[len_r + 6] == 0x00 and not (sig[len_r + 7] & 0x80):
        return False
    return True


# ------------------------------------------------------------------ 1. model counting
class _Need(Exception):
    def __init__(self, i):
        self.i = i


class _Lazy:
    """A byte string of fixed length whose bytes get a value only when they are read."""

    def __init__(self, length, known):
        self.length, self.known = length, known

    def __len__(self):
        return self.length

    def __getitem__(self, i):
        if not isinstance(i, int):
            raise TypeError('the predicate must read single bytes')
        if not 0 <= i < self.length:
            raise IndexError(i)
        if i not in self.known:
            raise _Need(i)
        return self.known[i]


def count_models(pred, length=32):
    """(number of strings of this length satisfying `pred`, runs it took, positions read on
    some accepting run).

    Each accepting run stands for a cylinder: the bytes it read are fixed, the rest are free.
    A position outside the returned set is free in every cylinder, so the solution set is
    (something) x (all 256 values of that byte).
    """
    runs = 0
    read = set()

    def go(known):
        nonlocal runs
        runs += 1
        try:
            ok = pred(_Lazy(length, known))
        except _Need as need:
            total = 0
            for v in range(256):
                known[need.i] = v
                total += go(known)
            del known[need.i]
            return total
        if not ok:
            return 0
        read.update(known)
        return 256 ** (length - len(known))

    return go({}), runs, read


# ------------------------------------------------------------------ 2. closed form
def integer_encodings(n):
    """DER encodings of a non-negative INTEGER in exactly n >= 1 content bytes."""
    if n == 1:
        return 128                                   # top bit clear
    # first byte 0x01..0x7f and anything after, or 0x00 followed by a byte with the top bit set
    return (127 * 256 + 128) * 256 ** (n - 2)


def closed_form(length=32):
    body = length - 7                                # lr + ls
    return 256 * sum(integer_encodings(lr) * integer_encodings(body - lr)
                     for lr in range(1, body) if lr <= 0xff and 5 + lr < length)


# ------------------------------------------------------------------ exact logarithms
def log2_between(x, lo, hi, scale=10**6):
    """True iff lo < log2(x) < hi for a positive Fraction x, by integer arithmetic only.

    lo and hi are Fractions with denominators dividing `scale`."""
    num, den = x.numerator, x.denominator

    def above(bound):                                # log2(x) > bound ?
        b = bound * scale
        assert b.denominator == 1
        b = int(b)                                   # x^scale > 2^b
        left, right = num ** scale, den ** scale
        return left > (right << b) if b >= 0 else (left << -b) > right
    return above(lo) and not above(hi)


def density(length=32):
    """p as an exact Fraction."""
    return Fraction(closed_form(length), 256 ** length)


def bits(x):
    return -math.log2(x)


def single_family_fraction(length=32):
    """Fraction of solutions whose last byte, read as a hashtype, is SIGHASH_SINGLE-class.

    Exact, given that no accepting run reads the last byte (the caller checks that with
    `count_models`): the solutions are then a set of prefixes times all 256 last bytes, and 8
    of the 256 have (b & 0x1f) == 3.
    """
    return Fraction(sum(1 for b in range(256) if b & 0x1f == 3), 256)


def pick2_screen(pushes20):
    """(p20, bound): the exact probability that a uniform 20-byte string parses as strict DER,
    and the union bound on a lock with `pushes20` such pushes failing the generator's screen,
    both as Fractions.  The bound treats the pushes as uniform (they are hash outputs)."""
    p20 = density(20)
    return p20, pushes20 * p20


if __name__ == '__main__':
    counted, runs, read = count_models(is_valid_signature_encoding)
    closed = closed_form()
    p = density()
    print('model count   %d  (%d runs of the predicate)' % (counted, runs))
    print('closed form   %d' % closed)
    print('agree         %s' % (counted == closed))
    print('p             2^-%.6f' % bits(p))
    ok = log2_between(p, Fraction(-454260, 10**4), Fraction(-454258, 10**4), scale=10**4)
    print('exact check   -45.4260 < log2 p < -45.4258: %s' % ok)
    print('hashtype byte %s by any accepting run (bytes read: 0..%d)'
          % ('never read' if 31 not in read else 'READ', max(read)))
    f = single_family_fraction()
    print('SINGLE family %s of the solutions; filtering costs %.6f bits'
          % (f, math.log2(1 / (1 - f))))
    counted20 = count_models(is_valid_signature_encoding, 20)[0]
    p20, bound = pick2_screen(154)
    print('20-byte DER   2^-%.4f per push (model count %s closed form)'
          % (bits(p20), '==' if counted20 == closed_form(20) else '!='))
    print('pick2 screen  a v1 lock (154 twenty-byte pushes) is rejected with probability'
          ' <= 2^-%.2f' % bits(bound))
