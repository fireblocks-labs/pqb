"""Tests for the key-multiplicity lemma.

    cd formal && PYTHONPATH=../pqb/src python3 -m unittest test_multiplicity

The Lean test skips itself when `lean` is not on the PATH (as on CI).
"""
import os
import shutil
import subprocess
import unittest

import multiplicity as M

HERE = os.path.dirname(os.path.abspath(__file__))


class LeanProof(unittest.TestCase):
    @unittest.skipUnless(shutil.which('lean'), 'lean is not installed')
    def test_lean_accepts_every_proof(self):
        src = os.path.join(HERE, 'Multiplicity.lean')
        with open(src) as f:
            text = f.read()
        self.assertNotIn('sorry', text)
        self.assertNotIn('axiom ', text)
        run = subprocess.run(['lean', src], capture_output=True, text=True)
        self.assertEqual((run.returncode, run.stdout, run.stderr), (0, '', ''))


class ToyCurves(unittest.TestCase):
    """Real ECDSA verification against the theorem, for every r, s, z and every key."""

    def test_p43(self):
        t = M.check_toy(43)
        self.assertEqual((t['n'], t['cases']), (31, 30 * 30 * 31))
        self.assertGreater(t['r_with_four_points'], 0)

    def test_p79(self):
        t = M.check_toy(79)
        self.assertEqual(t['n'], 67)
        self.assertGreater(t['r_with_four_points'], 0)

    def test_the_second_x_candidate_is_needed(self):
        # a signature whose r has x = r and x = r + n both on the curve really has four keys
        n, table = M.toy_curve(43)
        four = [r for r in range(1, n)
                if sum(1 for k in range(1, n) if table[k][0] % n == r) == 4]
        self.assertTrue(four)
        r, s, z = four[0], 1, 0
        keys = [q for q in range(1, n)
                if (z + r * q) % n and table[(z + r * q) % n][0] % n == r]
        self.assertEqual(len(keys), 4)


class Secp256k1(unittest.TestCase):
    def test_point_counts(self):
        self.assertEqual(len(M.points_for_r(0x81)), 4)           # the round menus' r
        # the pin menu's r (v1), and the dummy signatures' r
        self.assertEqual(len(M.points_for_r(1)), 2)
        self.assertEqual(len(M.points_for_r(M.GX)), 2)           # a wide r: r + n >= p
        self.assertEqual(M.points_for_r(5), [])                  # x = 5 is not on the curve

    def test_libsecp256k1_parses_three_encodings(self):
        self.assertTrue(M.check_encodings())

    def test_shipped_lock_matches_published_m(self):
        from pqb import configs
        got = M.check_lock()
        self.assertEqual([g['m'] for g in got], [s['m'] for s in configs.get().stages])
        self.assertEqual([(g['points'], g['encodings']) for g in got], [(2, 3), (4, 3), (4, 1)])

    def test_v1_layout_behind_the_counts(self):
        # v1 sets r = 1 in the pinning menu (2 points) and 0x81 in both round menus (4 points),
        # and only the last round carries OP_SIZE <33> OP_EQUALVERIFY (1 encoding)
        from pqb import configs, _research  # noqa: F401
        import l1gen
        res = l1gen.build(**dict(configs.get().build_kwargs(), real_puzzles=True))
        self.assertEqual(M.size33_stages(res), {2})
        rs = [M.der_rs(menu['sigs'][0])[0] for menu in [res['menu']] + list(res['rmenu'])]
        self.assertEqual(rs, [1, 0x81, 0x81])

    def test_private_seed_lock_has_the_same_m(self):
        # a fixed test seed that never held funds
        from pqb import configs, _research  # noqa: F401
        import l1gen
        res = l1gen.build(**dict(configs.get().build_kwargs(seed=bytes(range(1, 33))),
                                 real_puzzles=True))
        self.assertEqual([g['m'] for g in M.check_lock(res, digests=1, entries=1)], [6, 12, 4])


if __name__ == '__main__':
    unittest.main()
