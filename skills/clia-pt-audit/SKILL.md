---
name: clia-pt-audit
description: Audit clinical laboratory accreditation readiness across CLIA 2025 Proficiency Testing (CMS-3355-F), ISO 15189:2022 Annex A POCT comparability, cold-chain excursions, 6-element personnel competency holds, and SHA-256 audit ledger integrity.
allowed-tools: get-lab-readiness audit-clia-pt-competency verify-audit-ledger get-inventory-burnrate get-weekly-review-status
---

# CLIA 2025 & ISO 15189 Accreditation Audit Playbook

Follow this read-only audit workflow whenever a laboratory director, quality manager, or inspector asks for accreditation readiness, proficiency testing streaks, POCT Annex A gaps, competency holds, or audit-chain verification. See `references/standards-map.md` for regulatory citations and retention horizons.

## Guardrails

- This playbook is strictly read-only. Never alter records or invent scores, retention dates, or hash-verification outcomes.
- Cite exact regulatory clauses returned by deterministic Forge SQL tools (42 CFR 493.1105, 42 CFR 493.1236, 42 CFR 493.1252, 42 CFR 493.1256, ISO 15189:2022 Clauses 6.2–8.7 and Annex A).
- Never claim LabVigil is FDA Cleared or CLIA Certified; frame outputs as administrative QMS readiness evidence supporting local inspection preparation.

## Procedure

1. **Retrieve overall readiness snapshot:** Call `get-lab-readiness` (passing `projectKey` if available for Teamwork Graph ownership context) to summarize active QC locks, EP26 lot-drift alerts, open CAPAs, PT streak risks, POCT Annex A status, and environmental excursions.
2. **Audit PT, POCT Annex A, cold chain, and competencies:** Call `audit-clia-pt-competency` (set `includePoct: true` when reviewing ward POCT governance) to identify rolling 3-event unsuccessful PT triggers, biannual alternative accuracy checks for removed analytes, cold-chain quarantined lots, and `OVERDUE_HOLD` staff competency gaps.
3. **Check inventory burn-rate & expiry risks:** Call `get-inventory-burnrate` (passing `labId` when scoped) to surface lots approaching depletion (`<= 25%` / `<= 10%` / `< 7 days` remaining), approaching shelf or open-stability expiry, or awaiting release from quarantine.
4. **Check weekly director review status:** Call `get-weekly-review-status` (passing `labId` when scoped) to report signed versus pending or overdue weekly QC review packets, including zero-QC weeks and SHA-256 snapshot sign-off status.
5. **Verify tamper-evident ledger integrity:** Call `verify-audit-ledger` to recompute the full SHA-256 hash chain across `audit_ledger` and report `CHAIN INTACT` or flag exact sequence mismatches.
6. **Present structured inspection brief:** Group findings by severity (Immediate Blockers, Due Soon, Compliant), list exact regulatory citations and 42 CFR 493.1105 retention dates, and note next human verification actions.
