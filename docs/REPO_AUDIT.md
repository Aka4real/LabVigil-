# LabVigil Baseline Repository Audit (`docs/REPO_AUDIT.md`)

**Date:** 2026-12-21
**Repository:** `Aka4real/LabVigil-` (branch `feat/labvigil-qms-improvement`, based on `main` commit `1546ebb`)
**Target Spec:** `improvement.md` (Unified Master Improvement Specification)

## Stack & Runtime Posture

- **Platform:** Atlassian Forge (`nodejs24.x`, `512 MB`), `Runs on Atlassian` (**zero external egress**), App ID `ari:cloud:ecosystem::app/bbd73096-370e-44db-8390-b80fa34f5977`.
- **Persistence:** Forge SQL (`engine: mysql` / TiDB) with single-statement execution (`assertSingleStatementSql`), `VARCHAR(36)` UUID primary keys, no `FOREIGN KEY` constraints, no multi-statement SQL transactions, optimistic locking (`version INT`), and Forge KVS schema marker (`schema:v012`).
- **Root dependencies:** `@forge/api`, `@forge/events`, `@forge/kvs`, `@forge/resolver`, `@forge/sql`, `typescript ^5.8.2`, `vitest ^3.0.8`.
- **Custom UI:** `static/labvigil-ui/` using React `18.3.1`, Vite `6.2.0` (`base: './'`), `@forge/bridge ^7.4.0`, zero external CDNs, local inline React SVG charts.

## Existing Modules Inventory

| Layer | Files | Status |
| :--- | :--- | :--- |
| **Manifest (`manifest.yml`)** | `sql`, `jira:globalPage`, `jira:issuePanel`, `jira:workflowValidator`, `trigger` (installed/upgraded, `jira:updated:issue`), `scheduledTrigger` (hourly watchdog), `consumer` (`900s`), `rovo:agent`, 2 `rovo:skill`s, `rovo:mcp` (6 read-only tools), 8 `action`s | Preserved & extended in M6/M8 |
| **Pure Engine (`src/engine/`)** | `types.ts`, `westgard.ts`, `sigma.ts`, `ep26Drift.ts`, `rcvLookback.ts`, `phiGuard.ts`, `clia2025Rulebook.ts`, `competency.ts`, `capaGate.ts`, `csvParser.ts`, `auditChain.ts` | Zero `@forge/*` imports; 100% preserved & extended |
| **Storage (`src/storage/`)** | `migrations.ts` (`v001`–`v012`: 12 tables), `repo.ts` (parameterized single-statement SQL, UTC datetime normalization, optimistic locking, SHA-256 `audit_ledger`) | Preserved intact; wrapped by `scopedRepo.ts` + additive `v013`–`v024` |
| **Services (`src/services/`)** | `qcWorkflow.ts`, `seeder.ts` (Cohort A), `jiraClient.ts`, `confluenceClient.ts`, `evidencePack.ts`, `twgClient.ts`, `rovoRouter.ts` | Preserved & extended |
| **Custom UI (`static/labvigil-ui/src/`)** | 6 views (`OverviewIqcView`, `ReagentLotsEp26View`, `CapaHubView`, `CapaPanelView`, `AccreditationReadinessView`, `AuditEvidenceView`), 3 SVG charts (`LeveyJenningsSvg`, `SigmaMatrixSvg`, `Ep26DriftSvg`), `tokens.css`, `Icons.tsx`, `StatusBadge.tsx`, `CsvImportModal.tsx`, `RovoLaunchButton.tsx` | Expanded into full role-adaptive QMS workspace |
| **Tests (`tests/`)** | 13 Vitest suites (`westgard`, `sigma`, `ep26Drift`, `rcvLookback`, `phiGuard`, `compliance`, `versioning`, `migrations`, `repo`, `seeder`, `services`, `jiraClient`, `uiHelpers`) | Preserved & expanded |

## Key Constraints & Gaps to Address (M0–M9)

1. **Multi-tenancy & RBAC:** No `labs`, `lab_memberships`, `platform_admins`, or server-side `can()` engine yet. Existing tables lack `lab_id` scoping.
2. **Equipment, Panels & Analytes:** Analyzers are stored only as string `analyzer_id` on `lab_assays` with no `instruments`, `instrument_slots`, `instrument_events`, `test_panels`, or `is_calculated` filtering.
3. **Batch Inventory & Requisitions:** Only `reagent_lots` and `qc_control_lots` exist; missing `inventory_products`, `inventory_lots`, dual shelf/onboard expiry, append-only `stock_ledger` (`SUM(delta_units)`), patient-tally sync, burn-rate alerts, and requisition pipeline.
4. **QC Engine & Bench UX:** `westgard.ts` needs `evaluateRun()` contract with 14 canonical vectors, dual-stream `4-1s`/`10x`, optional `7T`, plain-language messages, `qc_events`, `qc_values`, configurable `max_retries`, offline draft queue, and append-only voiding.
5. **Calibration, Investigator, Tickets, Weekly Reviews & Jobs:** Missing first-class `calibrations`, `investigator.ts` weighted triangulation, unified `tickets` w/ SLA escalation hops, 6-part `weekly_reviews` w/ section-open tracking & PIN/SHA-256 sign-off, 12 reports + ZIP Inspection Pack, Notification Center, 7 scheduled jobs, and Cohort B 60-day seed.
6. **Audit/PHI Compatibility Note:** `createAuditLedgerEntry()` enforces `assertNoPhi()` (blocks email/phone/street address). Lab contact metadata must never be written raw into `audit_ledger` payloads.
7. **Tooling Note:** Forge CLI (`forge lint`) is not installed in this VM; static manifest verification is enforced via `tests/manifest.test.ts` and logged in `docs/PROGRESS.md`.
