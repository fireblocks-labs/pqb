# formal/: exact counts behind the published security numbers

Two checks that re-derive the whitepaper's Section 5 figures from first principles, instead of
from measurement or approximation.

| file | what it establishes |
|---|---|
| [`density.py`](density.py) | `p`, the probability that a uniform 32-byte digest is a consensus-valid signature encoding, **exactly**: `p = 2^-45.4259`. Also the exact 20-byte rate behind the pick2 DER screen. |
| [`count.py`](count.py) | `SEC = 128.108` bits and the three exposure figures, assembled from `p`, the per-stage key multiplicities `m = 6 / 12 / 4` and the round and menu sizes |
| [`test_count.py`](test_count.py) | the tests below |

```console
$ PYTHONPATH=pqb/src python3 formal/density.py
$ PYTHONPATH=pqb/src python3 formal/count.py
$ cd formal && PYTHONPATH=../pqb/src python3 -m unittest test_count     # about 20 s
```

## The density, two ways

Under consensus the only way a puzzle's `OP_CHECKSIG` fails the script is Bitcoin Core's
`IsValidSignatureEncoding` (the DERSIG check; LOW_S, STRICTENC and NULLFAIL are policy). So the
puzzle predicate is exactly "this 32-byte string passes that function". `density.py` transcribes
it line for line and counts its solutions twice:

1. **Model counting.** The predicate runs on a string whose bytes are unknown. Each time it reads
   a byte with no value yet, the run forks into all 256 values. An accepting run that read `k`
   bytes stands for `256^(32-k)` strings. Nothing about the predicate is assumed. 4.6 million
   runs, about 5 seconds.
2. **Closed form.** A valid string is `30 1d 02 <lr> R 02 <ls> S <hashtype>` with
   `lr + ls = 25`; an integer of `L` bytes has 128 encodings if `L = 1` and
   `(127·256 + 128)·256^(L-2)` otherwise; the hashtype byte is free.

The two agree to the last integer. The check that `-45.4260 < log2 p < -45.4258` is done in exact
integer arithmetic, not floating point.

Two by-products:

- **The SIGHASH_SINGLE filter.** No accepting run reads the last byte, so the hashtype is uniform
  over solutions and exactly 1 in 32 is `SINGLE`-class. Filtering costs `log2(32/31) = 0.04580`
  bits. (The docs currently round this to 0.0459. A separate PR fixes that.)
- **The pick2 DER screen (v1).** v1's HORS table selects with `OP_DUP OP_PICK`, which is sound
  only if no 20-byte script constant parses as strict DER (`l1gen.der_screen`, rule R2). The
  same count at length 20 gives `2^-46.4254` per push. A v1 lock has 154 such pushes, so the
  generator rejects a lock with probability at most `2^-39.16`.

The tests also run every other copy of the predicate in the repo on 5,540 samples built to hit
both answers: `rules.strict_der`, `grind.parse_strict_der`, `l1gen.is_strict_der` and, when
`node` can run TypeScript directly, the explorer's `isValidSignatureEncoding`. And they re-check
the shipped locks (the frozen research artefact and two random seeds) with the counted predicate.
This is independent of the generator's own screen.

## The count

`count.py` turns `p` into the published figures under the whitepaper's assumption A2: for
transactions and selections the forger has not tried, the digests behave as independent uniform
strings. Then

    SEC = Σ_i ( log2(1/p) − log2 m_i ) − log2(Π_i S_i)

where `S_i` is the number of (selection, menu entry) choices the forger can open in stage `i`. The
`S_i` for each exposure case come from the selection count, `C(n_raw, t1) · C(n_hashed − t1, t2)`.
That formula is checked against brute-force enumeration.

| case | choices | SEC | Grover |
|---|---|---|---|
| one witness | 1 | 128.108 | 64.054 |
| one witness + one extra secret | 2^6.492 | 121.616 | 60.808 |
| one witness + the menu | 2^11.585 | 116.523 | 58.261 |
| two witnesses | 2^38.227 | 89.881 | 44.940 |

`test_figures_match_published` asserts each against `pqb.configs.get()` (the frozen
`published.json` for the latest version).

## What this does not cover

- The multiplicities `m_i` are taken from the published config, not re-derived here.
- That an accepted spend has the honest shape (each round opens `t_r` distinct entries, one menu
  entry per stage) is the whitepaper's argument and rule set (R1 to R8). It is taken as given.
- A2 is an assumption. "Grover = SEC / 2" is the query count of Grover search over
  transactions. That it is the best quantum attack is not established here.
