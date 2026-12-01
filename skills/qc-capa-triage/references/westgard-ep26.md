# Westgard Multirules & CLSI EP26-Ed2 Reference

## Westgard Strict-Inequality (`>`) Rules

- `1_2s`: `|z| > 2.0` — Warning trigger only (classic multirule mode; disabled in Sigma mode).
- `1_3s`: `|z| > 3.0` — Random error; immediate rejection across all Sigma tiers.
- `R_4s`: Within-run only; `z_a * z_b < 0` and `|z_a - z_b| > 4.0` — Random error; never evaluated cross-run.
- `2_2s` / `2of3_2s`: Two consecutive observations exceeding the same `±2.0 SD` limit — Systematic error.
- `4_1s` / `3_1s`: Four consecutive observations (three for 3-level controls) exceeding the same `±1.0 SD` limit — Systematic shift.
- `8_x` / `10_x` (`6_x` / `9_x`): Consecutive observations strictly on the same side of the target mean (`z > 0` or `z < 0`).

## Anti-"Repeat-Until-It-Passes" Hard Lock

Once an assay is `OUT_OF_CONTROL`, blind repeat QC runs without a logged troubleshooting intervention are blocked (`REPEAT_QC_BLOCKED`) and recorded in `audit_ledger`.

## CLSI EP26-Ed2 Cumulative Lot Drift

- Critical Difference: `CD = 0.5 * TEa`
- Pairwise Rejection Limit: `RL = 0.6 * CD`
- Compounded Cumulative Drift across lots `2..m`: `(prod(1 + delta_k / 100) - 1) * 100%`
- Biological coagulation reagents (`INR / PT`, `aPTT`) are explicitly exempt from fixed EP26 drift limits and managed via ISI/MNPT calibration.

## CAPA Release Gate Prerequisites (42 CFR 493.1282 & ISO 15189:2022 Clause 7.3.7.2 / 8.7)

1. Documented root cause and corrective action (bare `"clerical error"` rejected).
2. Post-intervention acceptable recovery QC run.
3. Bracketed patient-impact lookback documented (aggregate specimen count + zero `PENDING_RETEST` opaque accessions + clinician notification logged for `CORRECTED_REPORT_REQUIRED`).
4. Authorized supervisory sign-off recorded in the SHA-256 `audit_ledger`.
