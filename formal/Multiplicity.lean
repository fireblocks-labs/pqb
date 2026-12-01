/-
Key multiplicity: which public keys does a fixed ECDSA signature accept?

A PQB stage hard-codes (or commits to) a signature (r, s) and lets the spender supply the key.
The security count needs to know exactly how many keys verify a given digest z, because every
accepted key is one more try at the hash-to-signature puzzle, for the forger as well.

THEOREM (`verify_iff`).  For r, s nonzero, a key Q verifies (r, s) on z if and only if
    Q = r⁻¹ (s R − z G)   for some point R ≠ O whose x-coordinate reduces to r.
`recover_forward` and `forward_recover` say R ↦ Q is a bijection, so distinct R give distinct
keys: the number of accepted points is exactly the number of such R (2 or 4 on secp256k1;
`multiplicity.py` counts them and checks the model against libsecp256k1).

MODEL.  No Mathlib.  The curve group is any commutative group `G` acted on by a scalar field
`F`, which is what a group of prime order n is over the integers mod n.  `xr : G → F` stands
for "x-coordinate, reduced mod n"; nothing is assumed about it.  ECDSA verification is
    X = (z s⁻¹) G + (r s⁻¹) Q,   accept iff X ≠ O and xr X = r.

Check with:  lean formal/Multiplicity.lean     (no output means every proof was accepted)
-/

namespace PQB

/-- A commutative group `G` with a scalar action of a field `F`: exactly the axioms used. -/
structure Model (F G : Type) where
  mul : F → F → F
  inv : F → F
  one : F
  zeroF : F
  add : G → G → G
  neg : G → G
  zero : G
  smul : F → G → G
  mul_comm : ∀ a b, mul a b = mul b a
  mul_assoc : ∀ a b c, mul (mul a b) c = mul a (mul b c)
  mul_one : ∀ a, mul a one = a
  mul_inv : ∀ a, a ≠ zeroF → mul a (inv a) = one
  add_comm : ∀ p q, add p q = add q p
  add_assoc : ∀ p q t, add (add p q) t = add p (add q t)
  add_zero : ∀ p, add p zero = p
  add_neg : ∀ p, add p (neg p) = zero
  mul_smul : ∀ a b p, smul (mul a b) p = smul a (smul b p)
  one_smul : ∀ p, smul one p = p
  smul_add : ∀ a p q, smul a (add p q) = add (smul a p) (smul a q)
  smul_neg : ∀ a p, smul a (neg p) = neg (smul a p)

variable {F G : Type} (M : Model F G)

/-- The point ECDSA verification computes from the key `Q`. -/
def forward (g : G) (r s z : F) (Q : G) : G :=
  M.add (M.smul (M.mul z (M.inv s)) g) (M.smul (M.mul r (M.inv s)) Q)

/-- Key recovery: `r⁻¹ (s R − z G)`. -/
def recover (g : G) (r s z : F) (R : G) : G :=
  M.smul (M.inv r) (M.add (M.smul s R) (M.neg (M.smul z g)))

/-- ECDSA verification of `(r, s)` on digest `z` under key `Q`. -/
def verify (xr : G → F) (g : G) (r s z : F) (Q : G) : Prop :=
  forward M g r s z Q ≠ M.zero ∧ xr (forward M g r s z Q) = r

-- field and group identities --------------------------------------------------------------

theorem cancel_right (s a : F) (hs : s ≠ M.zeroF) : M.mul s (M.mul a (M.inv s)) = a := by
  rw [← M.mul_assoc, M.mul_comm s a, M.mul_assoc, M.mul_inv s hs, M.mul_one]

theorem cancel_mid (r a : F) (hr : r ≠ M.zeroF) : M.mul (M.mul r a) (M.inv r) = a := by
  rw [M.mul_assoc, cancel_right M r a hr]

theorem inv_mul (r : F) (hr : r ≠ M.zeroF) : M.mul (M.inv r) r = M.one := by
  rw [M.mul_comm, M.mul_inv r hr]

theorem add_add_neg (p q : G) : M.add (M.add p q) (M.neg p) = q := by
  rw [M.add_comm p q, M.add_assoc, M.add_neg, M.add_zero]

theorem add_add_neg' (p q : G) : M.add p (M.add q (M.neg p)) = q := by
  rw [M.add_comm q (M.neg p), ← M.add_assoc, M.add_neg, M.add_comm, M.add_zero]

-- the bijection ---------------------------------------------------------------------------

/-- Scaling the verification point by `s` gives `z G + r Q`. -/
theorem smul_forward (g : G) (r s z : F) (Q : G) (hs : s ≠ M.zeroF) :
    M.smul s (forward M g r s z Q) = M.add (M.smul z g) (M.smul r Q) := by
  unfold forward
  rw [M.smul_add, ← M.mul_smul, ← M.mul_smul, cancel_right M s z hs, cancel_right M s r hs]

/-- Recovery undoes verification: the key is determined by the point it produced. -/
theorem recover_forward (g : G) (r s z : F) (Q : G) (hr : r ≠ M.zeroF) (hs : s ≠ M.zeroF) :
    recover M g r s z (forward M g r s z Q) = Q := by
  unfold recover
  rw [smul_forward M g r s z Q hs, add_add_neg, ← M.mul_smul, inv_mul M r hr, M.one_smul]

/-- Verification undoes recovery: the recovered key produces exactly the point `R`. -/
theorem forward_recover (g : G) (r s z : F) (R : G) (hr : r ≠ M.zeroF) (hs : s ≠ M.zeroF) :
    forward M g r s z (recover M g r s z R) = R := by
  unfold forward recover
  rw [← M.mul_smul, cancel_mid M r (M.inv s) hr, M.smul_add, ← M.mul_smul,
    inv_mul M s hs, M.one_smul, M.smul_neg, ← M.mul_smul, M.mul_comm (M.inv s) z,
    add_add_neg']

/-- THE THEOREM.  The keys that verify `(r, s)` on `z` are exactly the recovered keys of the
    points `R ≠ O` whose reduced x-coordinate is `r`. -/
theorem verify_iff (xr : G → F) (g : G) (r s z : F) (Q : G)
    (hr : r ≠ M.zeroF) (hs : s ≠ M.zeroF) :
    verify M xr g r s z Q ↔
      ∃ R, R ≠ M.zero ∧ xr R = r ∧ Q = recover M g r s z R := by
  constructor
  · intro h
    exact ⟨forward M g r s z Q, h.1, h.2, (recover_forward M g r s z Q hr hs).symm⟩
  · intro ⟨R, hR0, hRx, hQ⟩
    unfold verify
    rw [hQ, forward_recover M g r s z R hr hs]
    exact ⟨hR0, hRx⟩

/-- Distinct points give distinct keys, so the keys are counted by the points. -/
theorem recover_injective (g : G) (r s z : F) (R R' : G)
    (hr : r ≠ M.zeroF) (hs : s ≠ M.zeroF)
    (h : recover M g r s z R = recover M g r s z R') : R = R' := by
  have h1 := forward_recover M g r s z R hr hs
  have h2 := forward_recover M g r s z R' hr hs
  rw [h] at h1
  exact h1.symm.trans h2

/-- Negating `s` (Bitcoin Core normalises a high `s` to `n − s` before verifying) permutes the
    recovered keys: the key of `R` under `−s` is the key of `−R` under `s`.  The set of accepted
    keys is therefore the same, because `R` and `−R` share an x-coordinate.  Stated with the two
    facts about negation that are used. -/
theorem recover_neg_s (g : G) (r s s' z : F) (R : G)
    (hneg : ∀ p, M.smul s' p = M.smul s (M.neg p)) :
    recover M g r s' z R = recover M g r s z (M.neg R) := by
  unfold recover
  rw [hneg]

end PQB
