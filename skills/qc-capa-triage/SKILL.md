---
name: qc-capa-triage
description: Triage clinical laboratory internal quality control (IQC) Westgard deviations, inspect CLSI EP26-Ed2 reagent lot drift clues, check CAPA release-gate readiness, and guide human-confirmed corrective actions without inventing statistics or bypassing out-of-control locks.
allowed-tools: evaluate-qc-status inspect-lot-drift inspect-capa-gate inspect-failure-suspects get-calibration-status create-lab-capa log-corrective-action
---

# Clinical QC & CAPA Triage Playbook

Follow this deterministic workflow whenever a laboratory scientist or supervisor asks about an internal quality control (IQC) warning, Westgard rejection, reagent lot drift, or CAPA ticket status. See `references/westgard-ep26.md` for rule definitions and regulatory citations.

## Guardrails

- Never fabricate Z-scores, target means, SDs, Six-Sigma scores, or compliance approvals. Always read deterministic state from Forge SQL tools first.
- Treat reagent lot changes and cumulative CLSI EP26-Ed2 drift as **contributing investigation clues**—never declare an unverified root cause or approve CAPA closure autonomously.
- Enforce Zero-PHI by Design: reject any input containing patient names, MRNs, DOBs, phone numbers, or other HIPAA Safe Harbor identifiers.
- Before invoking `create-lab-capa` or `log-corrective-action`, display the exact structured payload to the user and wait for explicit confirmation.

## Procedure

1. **Inspect active QC status:** Call `evaluate-qc-status` for the affected `assayCode` to retrieve current Z-scores, active `limit_version`, warnings (`1_2s`) versus rejections (`1_3s`, `2_2s`, `R_4s`, `4_1s`, `8_x`/`10_x`), Six-Sigma / QGI metrics, and lock state (`IN_CONTROL`, `OUT_OF_CONTROL`, `LOT_DRIFT_HOLD`).
2. **Check reagent lot genealogy & cumulative drift:** Call `inspect-lot-drift` for the same `assayCode` to surface pairwise CLSI EP26-Ed2 checks alongside compounded cumulative drift against Baseline Lot #1 as an investigation clue.
3. **Check calibration validity:** Call `get-calibration-status` for the affected `assayCode` (and `labId` when scoped) to inspect the latest calibration outcome, expiration status, and any pending countersign review before recommending a repeat run.
4. **Rank root-cause clues:** Call `inspect-failure-suspects` for the affected `assayCode` to present the top weighted investigation suspects (Reagent, Control material, Calibration, Instrument, or Technique) with their plain-language evidence. Always frame these as investigation leads only, never automatic verdicts.
5. **Inspect CAPA release gate (if a ticket exists):** Call `inspect-capa-gate` with `issueKey` to report which of the 4 mandatory closure prerequisites remain open (root cause & corrective action, verified post-intervention repeat QC, bracketed patient-impact lookback review, supervisory sign-off).
6. **Human-confirmed writes only:**
   - If a nonconformity requires a new linked Jira CAPA ticket, draft a de-identified payload and ask for confirmation before calling `create-lab-capa`.
   - If the assay is `OUT_OF_CONTROL` and the scientist has completed bench troubleshooting (such as `RECALIBRATED`, `NEW_QC_VIAL`, `NEW_REAGENT_LOT`, `PROBE_MAINTENANCE`, or `CONTROL_RECONSTITUTED`), confirm the de-identified note before calling `log-corrective-action` to legally unlock recovery QC evaluation.
