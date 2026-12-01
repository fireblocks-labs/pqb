"""Tests for the DER density and the assembled count.

    cd formal && PYTHONPATH=../pqb/src python3 -m unittest test_count

Self-contained: nothing is written to disk and no network, Docker or GPU is used.
"""
import json
import math
import os
import random
import shutil
import subprocess
import unittest
from fractions import Fraction

import count
import density as D

HERE = os.path.dirname(os.path.abspath(__file__))
DER_TS = os.path.join(HERE, '..', 'explorer', 'src', 'btc', 'der.ts')


def samples(seed=1, n=400):
    """Valid encodings built from the grammar, every one-byte neighbour of some, and noise."""
    rng = random.Random(seed)
    out = []

    def integer(length):
        while True:
            b = bytes(rng.randrange(256) for _ in range(length))
            if b[0] & 0x80 or (length > 1 and b[0] == 0 and not b[1] & 0x80):
                continue
            return b
    for i in range(n):
        total = 32 if i % 2 == 0 else rng.randrange(9, 74)
        lr = rng.randrange(1, total - 7)
        ls = total - 7 - lr
        good = (bytes([0x30, total - 3, 0x02, lr]) + integer(lr) + bytes([0x02, ls])
                + integer(ls) + bytes([rng.randrange(256)]))
        out.append(good)
        if i < 40:
            for pos in range(len(good)):
                for delta in (1, 0x80, 0xff):
                    out.append(good[:pos] + bytes([good[pos] ^ delta]) + good[pos + 1:])
        out.append(bytes(rng.randrange(256) for _ in range(rng.choice((0, 8, 9, 20, 32, 73, 74)))))
    return out


class Density(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.counted, cls.runs, cls.read = D.count_models(D.is_valid_signature_encoding)

    def test_model_count_equals_closed_form(self):
        self.assertEqual(self.counted, D.closed_form())

    def test_p_is_the_published_value(self):
        p = Fraction(self.counted, 256 ** 32)
        self.assertTrue(D.log2_between(p, Fraction(-454260, 10**4), Fraction(-454258, 10**4),
                                       scale=10**4))
        self.assertAlmostEqual(-math.log2(p), 45.4259, places=4)

    def test_hashtype_byte_is_free_so_single_family_is_one_in_32(self):
        self.assertNotIn(31, self.read)
        self.assertEqual(D.single_family_fraction(), Fraction(1, 32))

    def test_counter_on_predicates_with_known_counts(self):
        self.assertEqual(D.count_models(lambda s: True, 3)[0], 256 ** 3)
        self.assertEqual(D.count_models(lambda s: s[0] == 7 and s[2] < 16, 3)[0], 16 * 256)
        self.assertEqual(D.count_models(lambda s: s[s[0] % 2 + 1] == 0, 3)[0], 256 * 256)

    def test_counter_against_brute_force_on_short_strings(self):
        # 9- and 10-byte signatures: few enough free bytes to enumerate the integers directly
        for length in (9, 10):
            self.assertEqual(D.count_models(D.is_valid_signature_encoding, length)[0],
                             D.closed_form(length))
        brute = sum(1 for r in range(256) for s in range(256)
                    if D.is_valid_signature_encoding(bytes([0x30, 6, 2, 1, r, 2, 1, s, 0])))
        self.assertEqual(brute * 256, D.closed_form(9))

    def test_wrong_predicates_give_other_counts(self):
        # without the "no needless leading zero" rule the count is larger
        def lax(sig):
            if len(sig) != 32 or sig[0] != 0x30 or sig[1] != 29 or sig[2] != 2:
                return False
            lr = sig[3]
            if 5 + lr >= 32:
                return False
            ls = sig[5 + lr]
            return (lr + ls == 25 and lr > 0 and ls > 0 and not sig[4] & 0x80
                    and sig[lr + 4] == 2 and not sig[lr + 6] & 0x80)
        self.assertGreater(D.count_models(lax)[0], self.counted)


class Ports(unittest.TestCase):
    """The repo's other copies of the predicate agree with the one that was counted."""

    @classmethod
    def setUpClass(cls):
        cls.samples = samples()
        cls.want = [D.is_valid_signature_encoding(s) for s in cls.samples]

    def test_samples_exercise_both_answers(self):
        self.assertGreater(sum(self.want), 300)
        self.assertGreater(len(self.want) - sum(self.want), 300)

    def test_python_ports(self):
        from pqb import _research, grind, rules  # noqa: F401  (_research puts l1gen on the path)
        import l1gen
        for s, want in zip(self.samples, self.want):
            self.assertEqual(l1gen.is_strict_der(s), want, s.hex())
            self.assertEqual(rules.strict_der(s), want, s.hex())
            self.assertEqual(grind.parse_strict_der(s) is not None, want, s.hex())

    @unittest.skipUnless(shutil.which('node') and os.path.exists(DER_TS), 'needs node')
    def test_explorer_typescript_port(self):
        js = ("import(process.argv[1]).then(m => { const v = JSON.parse(require('fs')"
              ".readFileSync(0, 'utf8')); console.log(JSON.stringify(v.map(h => "
              "m.isValidSignatureEncoding(Uint8Array.from(Buffer.from(h, 'hex')))))); })")
        run = subprocess.run(['node', '-e', js, os.path.abspath(DER_TS)],
                             input=json.dumps([s.hex() for s in self.samples]),
                             capture_output=True, text=True)
        if run.returncode != 0 and 'ERR_UNKNOWN_FILE_EXTENSION' in run.stderr:
            self.skipTest('this node cannot run TypeScript directly')
        self.assertEqual(run.returncode, 0, run.stderr)
        self.assertEqual(json.loads(run.stdout), self.want)


class Count(unittest.TestCase):
    def test_selection_formula_against_enumeration(self):
        for n_raw, n_hashed, t1, t2 in ((2, 5, 2, 3), (4, 8, 2, 3), (3, 7, 2, 2), (5, 9, 3, 2),
                                        (3, 3, 3, 1), (4, 4, 2, 2)):
            got = count.selections(range(n_raw), range(n_hashed), t1, t2)
            self.assertEqual(got, count.selections_formula(n_raw, n_hashed, t1, t2))

    def test_one_witness_leaves_one_choice(self):
        self.assertEqual(count.selections_formula(8, 17, 8, 9), 1)

    def test_figures_match_published(self):
        from pqb import configs
        cfg = configs.get()
        r = count.report(m=[s['m'] for s in cfg.stages], t=cfg.t, menu_k=cfg.menu_widths)
        self.assertAlmostEqual(r['one witness']['sec'], cfg.security['sec_bits'], places=3)
        self.assertAlmostEqual(r['one witness']['grover'], cfg.security['grover_bits'], places=3)
        exp = cfg.exposure
        self.assertAlmostEqual(r['one witness + one extra secret']['grover'],
                               exp['one_extra_preimage_grover'], places=3)
        self.assertAlmostEqual(r['one witness + the menu']['grover'],
                               exp['menu_disclosed_grover'], places=3)
        self.assertAlmostEqual(r['two witnesses']['grover'],
                               exp['second_broadcast_grover'], places=2)


class Pick2Screen(unittest.TestCase):
    """v1's pick2 HORS table is sound only if no 20-byte script constant parses as strict DER.
    The generator screens for that (l1gen.der_screen); this re-checks the shipped locks with the
    predicate counted above, and gives the exact rate the screen fires at."""

    def test_20_byte_density_two_ways(self):
        counted = D.count_models(D.is_valid_signature_encoding, 20)[0]
        self.assertEqual(counted, D.closed_form(20))
        p20, _ = D.pick2_screen(1)
        self.assertTrue(D.log2_between(p20, Fraction(-464255, 10**4), Fraction(-464253, 10**4),
                                       scale=10**4))

    def test_shipped_locks_have_no_der_parsable_20_byte_push(self):
        import secrets
        from pqb import _research  # noqa: F401
        from pqb.lock import Lock
        import l1gen
        # the frozen research artefact, and two locks at fresh random seeds
        locks = [Lock.build('PQB', None, _allow_public_seed=True)] + \
                [Lock.new('PQB', seed=secrets.token_bytes(32)) for _ in range(2)]
        for lock in locks:
            pushes = [d for _o, _op, d, _l in l1gen.parse_script(lock.script)
                      if d is not None and len(d) == 20]
            self.assertEqual(len(pushes), lock.manifest['der_screen']['pushes20'])
            self.assertGreater(len(pushes), 100)
            self.assertFalse(any(D.is_valid_signature_encoding(d) for d in pushes))

    def test_screen_rejects_about_one_lock_in_2_to_the_39(self):
        from pqb.lock import Lock
        n = Lock.build('PQB', None, _allow_public_seed=True).manifest['der_screen']['pushes20']
        _, bound = D.pick2_screen(n)
        self.assertTrue(D.log2_between(bound, Fraction(-40), Fraction(-39)))

if __name__ == '__main__':
    unittest.main()
