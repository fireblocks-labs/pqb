# Key multiplicity: the `m` in the security count

A PQB stage fixes a signature `(r, s)` (a menu entry) and lets the spender supply the key. Every
key that verifies is one more try at the hash-to-signature puzzle, for a forger as well. So the
count needs exactly how many key byte strings a stage accepts per digest. That is `m` in

    SEC = Σ_i ( log2(1/p) − log2 m_i )

and pqb publishes `m = 6 / 12 / 4` for the pin and the two rounds. This directory proves the
algebra in Lean and checks the curve, library and lock facts against libsecp256k1, on the v1
lock pqb builds today.

## The lemma

For `r, s ≠ 0`, a point `Q` verifies `(r, s)` on digest `z` if and only if

    Q = r⁻¹ (s R − z G)    for some point R ≠ O whose x-coordinate is congruent to r mod n,

and `R ↦ Q` is a bijection. So a stage accepts exactly `(number of such R) × (encodings the
script allows)` key byte strings, less one for the single `z` (per `R`) at which `sR = zG`.

It holds for any lock: nothing in it depends on the script layout.

## How it is checked

| part | where | how |
|---|---|---|
| the iff, the bijection, and that negating `s` (Core's low-S normalisation) only permutes the keys | [`Multiplicity.lean`](Multiplicity.lean) | Lean 4 core, no Mathlib, no axioms, no `sorry` |
| the model is ECDSA (x reduced mod n, the candidates `x = r` and `x = r + n`, the key `O`) | [`multiplicity.py`](multiplicity.py) A | real ECDSA against the lemma for every `(r, s, z)` and every key on two small curves `y² = x³ + 7` of prime order (p = 43 and 79) |
| the number of `R` on secp256k1 | B | `lift_x(r)` and `lift_x(r + n)`: 2 or 4 |
| encodings | C | libsecp256k1 (through `coincurve`) parses exactly three per point: compressed, uncompressed, parity-matching hybrid. `OP_SIZE <33> OP_EQUALVERIFY` leaves one |
| the shipped lock | D | per stage, every predicted key verifies under libsecp256k1, the `m` strings are distinct, and other keys fail |

```console
$ lean formal/Multiplicity.lean                          # silent when every proof is accepted
$ PYTHONPATH=pqb/src:formal python3 formal/multiplicity.py
$ cd formal && PYTHONPATH=../pqb/src python3 -m unittest test_multiplicity     # about 5 s
```

The Lean file builds with Lean 4 alone (tested with 4.29.1) in about a second. CI has no Lean
toolchain, so the Lean test skips itself there. The Python checks run in CI.

## Results on v1

| stage | `r` | points `R` | encodings | `m` | published |
|---|---|---|---|---|---|
| pin | `1` | 2 | 3 | 6 | 6 |
| round 0 | `0x81` | 4 | 3 | 12 | 12 |
| round 1 | `0x81` | 4 | 1 (size guard) | 4 | 4 |

The same `m` comes out for the frozen research artefact and for a lock at a fixed test seed. The
size guard is located in the script bytes. Only the stage boundaries come from the generator's
manifest.

## What it does not show

- **The Lean model is an abstraction.** It proves the statement for any commutative group acted
  on by a field. That secp256k1's group is one (prime order, cofactor 1) is a standard fact,
  used and not proved here.
- **libsecp256k1 is trusted** as the consensus verifier, through `coincurve`, on sampled
  digests. It is not itself verified.
- **`m` is not visible in the lock script.** A menu's `r` is behind its SHA-1 commitments, so
  from the script alone the bound for a stage without the size guard is 12 (4 points × 3), not 6.
  The pin's `m = 6` holds for locks built by this generator, which uses `r = 1` there. It
  becomes checkable by anyone once a spend reveals the menu entry.
- **The dummy-signature keys** are not counted: no puzzle hashes them.
